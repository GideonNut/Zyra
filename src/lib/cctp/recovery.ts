// TokenMessengerV2 DepositForBurn(address,uint256,address,bytes32,uint32,bytes32,bytes32,uint256,uint32,bytes)
const depositTopic = "0x0c8c1cbdc5190613ebd485511d4e2812cfa45eecb79d845893331fedad5130a5";
const word = (value: string) => "0x" + value.slice(2).toLowerCase().padStart(64, "0");
const hex = (n: number) => "0x" + n.toString(16);
export const validHash = (s: unknown): s is string => typeof s === "string" && /^0x[0-9a-f]{64}$/i.test(s);

type Plan = { chainId: number; messenger: string; data: string; token: string };
export type Intent = {
  state: "confirming"; payer: string; startBlock: number; cursor: number;
  attempt: string; candidate?: string;
};
type Transaction = { hash: string; chainId: string; from: string; to: string | null; input: string; blockHash: string };
type Receipt = { transactionHash: string; status: string; blockHash: string; blockNumber: string };
type Log = { transactionHash: string; removed?: boolean };
type Rpc = <T>(method: string, params: unknown[]) => Promise<T>;

export function baseRpc(chainId: number): Rpc {
  if (chainId !== 8453 && chainId !== 84532) throw new Error("Unsupported Base network");
  return async (method, params) => {
    const response = await fetch(chainId === 8453 ? "https://mainnet.base.org" : "https://sepolia.base.org", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("Base unavailable");
    const responseBody = await response.json();
    if (responseBody.error || !("result" in responseBody)) throw new Error("Base RPC failed");
    return responseBody.result;
  };
}

export async function head(rpc: Rpc) {
  const value = await rpc<string>("eth_blockNumber", []);
  if (!/^0x[0-9a-f]+$/i.test(value) || !Number.isSafeInteger(Number(value))) throw new Error("Invalid Base head");
  return Number(value);
}

export async function verifyBurn(rpc: Rpc, plan: Plan, hash: string, intent?: Intent) {
  const [tx, receipt] = await Promise.all([
    rpc<Transaction | null>("eth_getTransactionByHash", [hash]),
    rpc<Receipt | null>("eth_getTransactionReceipt", [hash]),
  ]);
  if (!tx) return "pending";
  if (tx.hash.toLowerCase() !== hash.toLowerCase() || Number(tx.chainId) !== plan.chainId ||
      tx.to?.toLowerCase() !== plan.messenger.toLowerCase() || tx.input !== plan.data ||
      (intent && tx.from.toLowerCase() !== intent.payer)) return "invalid";
  if (!receipt || receipt.blockHash !== tx.blockHash ||
      receipt.transactionHash.toLowerCase() !== hash.toLowerCase()) return "pending";
  if (intent && !(Number(receipt.blockNumber) >= intent.startBlock)) return "invalid";
  if (receipt.status === "0x0") return "reverted";
  return receipt.status === "0x1" ? "verified" : "pending";
}

// Each attempt watches roughly 30 minutes of Base blocks. A later cron still
// scans the historical window before expiring an abandoned wallet prompt.
export async function recoverBurn(rpc: Rpc, plan: Plan, intent: Intent, deadline: number) {
  if (intent.candidate) {
    const state = await verifyBurn(rpc, plan, intent.candidate, intent);
    if (state === "verified") return { hash: intent.candidate };
    if (state === "reverted") return { reverted: true };
  }
  const latest = await head(rpc);
  const end = intent.startBlock + 900;
  let cursor = intent.cursor;
  for (let page = 0; page < 5 && cursor <= Math.min(latest, end) && Date.now() < deadline; page++) {
    const to = Math.min(latest, end, cursor + 199);
    const logs = await rpc<Log[]>("eth_getLogs", [{
      address: plan.messenger, fromBlock: hex(cursor), toBlock: hex(to),
      topics: [depositTopic, word(plan.token), word(intent.payer)],
    }]);
    if (!Array.isArray(logs)) throw new Error("Invalid Base log response");
    for (const log of logs) {
      if (log.removed || !validHash(log.transactionHash)) continue;
      const state = await verifyBurn(rpc, plan, log.transactionHash, intent);
      if (state === "verified") return { hash: log.transactionHash };
      if (state === "pending") return { cursor };
    }
    // Revisit the recent tip on subsequent polls to tolerate short reorgs.
    cursor = Math.max(cursor, Math.min(to + 1, latest - 12));
    if (to >= latest - 12) break;
  }
  return cursor > end ? { expired: true } : { cursor };
}

// The attempt capability is issued only to the browser that reserved the invoice.
// Never allow a stale cancellation or second candidate to replace a broadcast.
export function intentAction(job: { state?: string; attempt?: string; candidate?: string },
  action: unknown, token: unknown, hash: unknown) {
  if (job.state !== "confirming" || typeof token !== "string" ||
      job.attempt !== token || job.candidate) return null;
  if (action === "cancel") return { state: "cancelled", pending: false };
  if (action === "submit" && validHash(hash)) return { candidate: hash };
  return null;
}
