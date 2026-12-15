// TokenMessengerV2 DepositForBurn(address,uint256,address,bytes32,uint32,bytes32,bytes32,uint256,uint32,bytes)
const depositTopic = "0x0c8c1cbdc5190613ebd485511d4e2812cfa45eecb79d845893331fedad5130a5";
const word = (value: string) => "0x" + value.slice(2).toLowerCase().padStart(64, "0");
const hex = (n: number) => "0x" + n.toString(16);
export const validHash = (s: unknown): s is string => typeof s === "string" && /^0x[0-9a-f]{64}$/i.test(s);

type Plan = { chainId: number; messenger: string; data: string; token: string };
export type Intent = {
  state: "confirming"; payer: string; startBlock: number; cursor: number;
  attempt: string; candidate?: string; created: number;
};
type Transaction = { hash: string; chainId: string; from: string; to: string | null; input: string; blockHash: string };
type Receipt = { transactionHash: string; status: string; blockHash: string; blockNumber: string };
type Log = { transactionHash: string; removed?: boolean; data?: string };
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

export const recoveryMs = 30 * 60 * 1000;
const overlap = 12;

// Scan by block number, expire by time. A delayed cron must cover the entire
// wallet prompt window even when the block cadence changes during checkout.
export async function recoverBurn(rpc: Rpc, plan: Plan, intent: Intent, deadline: number) {
  let invalidCandidate = false;
  if (intent.candidate) {
    const state = await verifyBurn(rpc, plan, intent.candidate, intent);
    invalidCandidate = state === "invalid";
    if (state === "verified") return { hash: intent.candidate };
    if (state === "reverted") return { reverted: true };
  }
  const latest = await head(rpc);
  const expires = intent.created + recoveryMs;
  const elapsed = Date.now() >= expires;
  let cursor = intent.cursor;
  // 200 blocks per request is the public Base RPC limit. Checkpoint progress
  // when a worker runs out of time so the next poll can continue.
  for (let page = 0; page < 5 && cursor <= latest && Date.now() < deadline; page++) {
    const to = Math.min(latest, cursor + 199);
    const logs = await rpc<Log[]>("eth_getLogs", [{
      address: plan.messenger, fromBlock: hex(cursor), toBlock: hex(to),
      topics: [depositTopic, word(plan.token), word(intent.payer)],
    }]);
    if (!Array.isArray(logs)) throw new Error("Invalid Base log response");
    for (const log of logs) {
      if (log.removed || !validHash(log.transactionHash)) throw new Error("Unstable Base log");
      const state = await verifyBurn(rpc, plan, log.transactionHash, intent);
      if (state === "verified") return { hash: log.transactionHash };
      if (state === "pending") return { cursor };
      // A sponsored wallet can wrap the call. If its deposit carries the same
      // padded hook data, require review instead of offering a second burn.
      const hookTail = plan.data.slice(2 + 8 + 8 * 64 + 64);
      if (state === "invalid" && hookTail && log.data?.toLowerCase().endsWith(hookTail.toLowerCase())) {
        return { review: log.transactionHash };
      }
    }
    cursor = Math.max(cursor, Math.min(to + 1, latest - overlap));
    if (to >= latest - overlap) break;
  }
  if (elapsed && cursor > intent.startBlock && cursor <= latest - overlap && Date.now() < deadline) {
    const block = await rpc<{ number: string; timestamp: string } | null>(
      "eth_getBlockByNumber", [hex(cursor - 1), false]);
    if (!block || Number(block.number) !== cursor - 1 || !/^0x[0-9a-f]+$/i.test(block.timestamp)) {
      throw new Error("Unverified Base scan boundary");
    }
    if (Number(block.timestamp) * 1000 >= expires) {
      // A wallet may have broadcast a still-pending or relayed transaction.
      // Never unlock a second burn just because its receipt is slow.
      if (!intent.candidate) return { expired: true };
      if (invalidCandidate) return { review: intent.candidate };
    }
  }
  return { cursor };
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
