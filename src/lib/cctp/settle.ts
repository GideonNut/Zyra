import { Contract, Keypair, rpc, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { getHorizonUrl, getNetworkPassphrase, getUsdcIssuer } from "../stellar";
import { baseUnits, decodeCircleBytes, DESTINATION, FINALITY, FORWARDER, live, matchesOrder, Order, SOURCE } from "./protocol";

const iris = live ? "https://iris-api.circle.com" : "https://iris-api-sandbox.circle.com";
const network = live ? "public" : "testnet";

export function relayer() {
  const secret = live ? process.env.CCTP_PUBLIC_RELAYER_SECRET : process.env.CCTP_TESTNET_RELAYER_SECRET;
  if (!secret) throw new Error("Stellar relayer is unavailable.");
  const server = new rpc.Server(live ? process.env.CCTP_PUBLIC_RPC_URL || "" : "https://soroban-testnet.stellar.org");
  return { server, signer: Keypair.fromSecret(secret) };
}

async function read(url: string) {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("Network check failed");
  return response.json();
}

type Balance = {
  asset_code: string; asset_issuer: string; is_authorized: boolean;
  limit: string; balance: string; buying_liabilities: string;
};

function units(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(7, "0"));
}

export async function preflight(order: Order) {
  baseUnits(order.amount);
  const { server, signer } = relayer();
  const [destination, fees, chain, account] = await Promise.all([
    order.receiver.startsWith("C") ? server.getContractData(order.receiver,xdr.ScVal.scvLedgerKeyContractInstance()).then(()=>null) : read(`${getHorizonUrl(network)}/accounts/${order.receiver}`),
    read(`${iris}/v2/burn/USDC/fees/${SOURCE}/${DESTINATION}`),
    server.getNetwork(),
    read(`${getHorizonUrl(network)}/accounts/${signer.publicKey()}`),
    server.getContractData(FORWARDER, xdr.ScVal.scvLedgerKeyContractInstance()),
  ]);
  if (chain.passphrase !== getNetworkPassphrase(network)) throw new Error("Stellar network mismatch");
  const native = account.balances.find((b: {asset_type: string}) => b.asset_type === "native");
  if (!native || Number(native.balance) < 2) throw new Error("Relayer needs XLM");
  const line: Balance | undefined = destination?.balances.find((b: Balance) =>
    b.asset_code === "USDC" && b.asset_issuer === getUsdcIssuer(network));
  if (destination && (!line?.is_authorized || units(line.limit) - units(line.balance) - units(line.buying_liabilities) < BigInt(order.amount))) {
    throw new Error("Recipient needs a USDC trustline with sufficient capacity");
  }
  if (!fees.some((f: {finalityThreshold: number; minimumFee: number}) =>
    f.finalityThreshold === FINALITY && f.minimumFee === 0)) throw new Error("Standard transfer fee changed");
}

export async function prepareMint(order: Order, hash: string) {
  const response = await fetch(`${iris}/v2/messages/${SOURCE}?transactionHash=${hash.toLowerCase()}`,
    { cache: "no-store", signal: AbortSignal.timeout(10000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Circle unavailable");
  const { messages } = await response.json();
  for (const item of messages ?? []) {
    if (item?.status !== "complete") continue;
    const bytes = decodeCircleBytes(item.message);
    const attestation = decodeCircleBytes(item.attestation);
    if (!bytes || !attestation || !matchesOrder(bytes, order)) continue;
    const { server, signer } = relayer();
    // Recovery may run on a different deployment long after preflight.
    const chain = await server.getNetwork();
    if (chain.passphrase !== getNetworkPassphrase(network)) throw new Error("Stellar network mismatch");
    const source = await server.getAccount(signer.publicKey());
    const operation = new Contract(FORWARDER).call("mint_and_forward",
      xdr.ScVal.scvBytes(bytes), xdr.ScVal.scvBytes(attestation));
    const tx = new TransactionBuilder(source, { fee: "1000", networkPassphrase: getNetworkPassphrase(network) })
      .addOperation(operation).setTimeout(120).build();
    const prepared = await server.prepareTransaction(tx);
    prepared.sign(signer);
    return prepared;
  }
  return null;
}
