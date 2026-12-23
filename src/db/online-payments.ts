import type { Pool } from "pg";
import { z } from "zod";
import { checkout, confirm } from "./checkout";
import { getPostgres } from "./runtime-pool";
import { transaction } from "./merchant-session";
import { JobStore, writeJob } from "./payment-jobs";
import { USDC, live } from "../lib/cctp/protocol";
import { baseRpc, validHash } from "../lib/cctp/recovery";
import { startCheckout } from "../lib/merchant/paystack";

export class Reverted extends Error {}
const queue = "onlineReceipts";
// Paystack permits hyphens, not underscores, in merchant references.
export function paystackId(ref: unknown) {
  return typeof ref === "string" && /^zyra-[a-f0-9]{32}$/.test(ref)
    ? ref.replace("-", "_")
    : null;
}
export async function initialize(
  id: string,
  email: string,
  pool: Pool = getPostgres(),
) {
  if (
    !/^zyra_[a-f0-9]{32}$/.test(id) ||
    !z.email().max(254).safeParse(email).success
  )
    return null;
  const order = await checkout(id, true, pool);
  if (!order?.available || order.provider !== "paystack:test") return null;
  const store = new JobStore(pool);
  const ref = store.collection(queue).doc(id);
  const claim = await store.runTransaction(async (tx) => {
    const old = (await tx.get(ref)).data();
    if (old?.paid) return;
    if (old?.accessCode) return { accessCode: String(old.accessCode) };
    // Existing open checkouts stored only the hosted checkout URL.
    if (old?.url) {
      if (typeof old.url !== "string") return;
      const url = new URL(old.url);
      if (
        url.origin !== "https://checkout.paystack.com" ||
        !/^\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)
      )
        return;
      return { accessCode: url.pathname.split("/")[1] };
    }
    if (Number(old?.creating) > Date.now()) return;
    tx.set(ref, { creating: Date.now() + 20000, due: Date.now() + 60000 });
    return { accessCode: "" };
  });
  if (!claim || claim.accessCode) return claim?.accessCode;
  const reference = id.replace("_", "-");
  const { access_code: accessCode } = await startCheckout({
    reference,
    email,
    amount: Number(order.amount),
    currency: "GHS",
    channels: [order.method],
  });
  return store.runTransaction(async (tx) => {
    const old = (await tx.get(ref)).data();
    if (old?.paid) return;
    tx.set(ref, { accessCode, due: Date.now() + 60000 });
    return accessCode as string;
  });
}
export async function verifyCharge(id: string, pool: Pool = getPostgres()) {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key?.startsWith("sk_test_") || !/^zyra_[a-f0-9]{32}$/.test(id))
    return false;
  const order = await checkout(id, false, pool);
  if (!order?.started || order.provider !== "paystack:test") return false;
  if (order.paid) return true;
  const reference = id.replace("_", "-");
  const res = await fetch(
    "https://api.paystack.co/transaction/verify/" + reference,
    {
      headers: { Authorization: "Bearer " + key },
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!res.ok) throw Error("Verification unavailable");
  const { data, status } = await res.json();
  if (status !== true || data?.status !== "success") return false;
  if (
    data.reference !== reference ||
    data.domain !== "test" ||
    data.currency !== "GHS" ||
    data.channel !== order.method ||
    !Number.isSafeInteger(data.amount) ||
    String(data.amount) !== order.amount ||
    !Number.isSafeInteger(data.fees) ||
    !(
      /^[1-9]\d*$/.test(String(data.id)) &&
      (typeof data.id === "string" || Number.isSafeInteger(data.id))
    )
  )
    throw Error("Charge mismatch");
  await transaction(pool, async (db) => {
    await confirm(db, id, order.provider, String(data.id), data.fees, order);
    await writeJob(db, { queue, id }, { paid: true });
  });
  return true;
}

// Append the random invoice ID to transfer calldata so identical payments
// to the same recipient can never be replayed against a second invoice.
export function transferData(id: string, to: string, amount: string) {
  return (
    "0xa9059cbb" +
    to.slice(2).toLowerCase().padStart(64, "0") +
    BigInt(amount).toString(16).padStart(64, "0") +
    id.slice(3)
  );
}
const transfer =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export async function verifyBase(
  id: string,
  hash: string,
  pool: Pool = getPostgres(),
  rpc = baseRpc(84532),
) {
  if (live || !validHash(hash) || !/^tw_[a-f0-9]{32}$/.test(id)) return false;
  const order = await checkout(id, false, pool);
  if (!order?.started || order.provider !== "base:84532" || !order.receiver)
    return false;
  if (order.paid) return true;
  hash = hash.toLowerCase();
  const [tx, receipt] = await Promise.all([
    rpc<{ hash: string; chainId: string; to: string | null; input: string; from: string; blockHash: string | null } | null>("eth_getTransactionByHash", [hash]),
    rpc<{ status: string; transactionHash: string; blockHash: string; blockNumber: string; logs: { removed?: boolean; address: string; topics: string[]; data: string }[] } | null>("eth_getTransactionReceipt", [hash]),
  ]);
  if (!tx) return false;
  const token = USDC.toLowerCase();
  const word = (a: string) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
  if (
    tx.hash !== hash ||
    Number(tx.chainId) !== 84532 ||
    tx.to?.toLowerCase() !== token ||
    tx.input !== transferData(id, order.receiver, order.amount)
  )
    throw Error("Transfer mismatch");
  const remember = async () => {
    const ref = new JobStore(pool).collection(queue).doc(id);
    await ref.store.runTransaction(async (tx) => {
      const old = (await tx.get(ref)).data();
      if (!old?.paid) tx.set(ref, { hash, due: Date.now() + 30000 });
    });
    return false;
  };
  if (!receipt) return remember();
  if (
    receipt.status === "0x0" &&
    receipt.transactionHash === hash &&
    tx.blockHash === receipt.blockHash
  ) {
    const ref = new JobStore(pool).collection(queue).doc(id);
    await ref.store.runTransaction(async (tx) => {
      if ((await tx.get(ref)).get("hash") === hash)
        tx.set(ref, { reverted: true });
    });
    throw new Reverted();
  }
  if (
    receipt.transactionHash !== hash ||
    receipt.blockHash !== tx.blockHash ||
    receipt.status !== "0x1" ||
    !receipt.logs.some(
      (l) =>
        !l.removed &&
        l.address.toLowerCase() === token &&
        l.topics[0] === transfer &&
        l.topics[1] === word(tx.from) &&
        l.topics[2] === word(order.receiver!) &&
        BigInt(l.data) === BigInt(order.amount),
    )
  )
    throw Error("Transfer mismatch");
  const block = await rpc<{ number: string }>("eth_getBlockByNumber", [
    "finalized",
    false,
  ]);
  if (!(Number(block?.number) >= Number(receipt.blockNumber)))
    return remember();
  const canonical = await rpc<{ hash: string }>("eth_getBlockByNumber", [
    receipt.blockNumber,
    false,
  ]);
  if (!canonical?.hash || canonical.hash !== receipt.blockHash)
    throw Error("Reorganized payment");
  await transaction(pool, async (db) => {
    await confirm(db, id, order.provider, hash, 0, order);
    await writeJob(db, { queue, id }, { paid: true });
  });
  return true;
}
export async function retryOnline(deadline: number, refs?: string[]) {
  const store = new JobStore(getPostgres());
  const docs = refs
    ? await store.getAll(...refs.map((id) => store.collection(queue).doc(id)))
    : await store.ready(queue);
  for (const doc of docs) {
    if (Date.now() >= deadline) break;
    if (!(Number(doc.get("due")) <= Date.now())) continue;
    try {
      await doc.ref.update(
        { due: Date.now() + 60000 },
        { lastUpdateTime: doc.updateTime },
      );
      if (doc.id.startsWith("zyra_")) await verifyCharge(doc.id);
      else {
        const hash = doc.get("hash");
        if (typeof hash === "string" && hash) await verifyBase(doc.id, hash);
      }
    } catch {
      console.warn("Receipt awaiting another verification");
    }
  }
}
