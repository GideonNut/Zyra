import { Account, Contract, Keypair, Networks, rpc, TransactionBuilder, xdr, scValToNative } from "@stellar/stellar-sdk";
import type {JobSnapshot as DocumentSnapshot} from "../../db/payment-jobs";
import { contractId, digest, enabled, queue, registryId } from "./queue";

const server = new rpc.Server("https://soroban-testnet.stellar.org");
const contract = new Contract(contractId);
const bytes = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(hex, "hex"));
const hex = (data: Uint8Array) => Buffer.from(data).toString("hex");
const idle = Number.MAX_SAFE_INTEGER;


async function reconcile(doc: DocumentSnapshot, deadline: number, verifyOnly = false) {
  const { termsHash, payment = "", mac, attempts = 0 } = doc.data()!;
  const save = (data: Record<string, unknown>) =>
    doc.ref.update(data, { lastUpdateTime: doc.updateTime });
  if (typeof termsHash !== "string" || typeof payment !== "string" ||
      typeof attempts !== "number" || mac !== digest("job", doc.id, termsHash, payment)) {
    await save({ state: "review", due: idle });
    return;
  }
  const signer = Keypair.fromSecret(process.env.ZYRA_TESTNET_REGISTRY_SECRET!);
  if (signer.publicKey() !== "GDMQAXL4GL4P26IWYAGUJJMSMXFWTJQSLWBUQHQJ5CXND6ONX4IBLIN7") {
    throw new Error("Unexpected registry recorder");
  }
  const source = await server.getAccount(signer.publicKey());
  const build = (method: string, ...args: xdr.ScVal[]) =>
    new TransactionBuilder(new Account(source.accountId(), source.sequenceNumber()), { networkPassphrase: Networks.TESTNET, fee: "1000" })
      .addOperation(contract.call(method, bytes(doc.id), ...args)).setTimeout(90).build();

  // Re-read after every submission, including uncertain outcomes and concurrent callbacks.
  const read = await server.simulateTransaction(build("get"));
  if (!rpc.Api.isSimulationSuccess(read) || !read.result) throw new Error("Registry read failed");
  const stored = scValToNative(read.result.retval);
  if (stored && (hex(stored.commitment) !== termsHash ||
      (stored.settlement && hex(stored.settlement) !== payment))) {
    await save({ state: "review", due: idle });
    return;
  }
  if (stored && (!payment || stored.settlement)) {
    await save({ state: payment ? "settled" : "issued", due: idle, attempts: 0 });
    return;
  }

  if (verifyOnly || Date.now() >= deadline) return;
  const method = stored ? "settle" : "issue";
  const prepared = await server.prepareTransaction(build(method, bytes(stored ? payment : termsHash)));
  if (Number(prepared.fee) > 10000000) throw new Error("Registry fee exceeds limit");
  prepared.sign(signer);
  // Optimistic claim before submission. A newer settlement must never be overwritten.
  await save({
    state: method + "Pending", [method + "Tx"]: hex(prepared.hash()),
    due: Date.now() + 15000, attempts: attempts + 1,
  });
  const result = await server.sendTransaction(prepared);
  // Wait for the shared recorder sequence to advance before building another write.
  if (result.status === "PENDING" || result.status === "DUPLICATE") {
    const outcome = await server.pollTransaction(result.hash, { attempts: 6 });
    if (outcome.status === "SUCCESS" && Date.now() < deadline) {
      // Confirm the new on-chain state in this run when possible. Never send
      // another transaction from the verification pass.
      const fresh = await doc.ref.get();
      if (fresh.exists && fresh.get(method + "Tx") === result.hash) {
        await reconcile(fresh, deadline, true);
      }
    }
  } else {
    console.warn("Registry submission requires retry", doc.id);
  }
}

export async function drainRegistry(deadline: number, references?: string[]) {
  if (!enabled()) return;
  const docs = references
    ? await queue().store.getAll(...references.map(ref => queue().doc(registryId(ref))))
    : await queue().store.ready(queue().id);
  for (const doc of docs) {
    if (!doc.exists || !(Number(doc.get("due")) <= Date.now())) continue;
    if (Date.now() >= deadline) break;
    try {
      if (Number(doc.get("attempts")) >= 10) {
        await doc.ref.update({ state: "review", due: idle }, { lastUpdateTime: doc.updateTime });
      } else {
        await reconcile(doc, deadline);
      }
    } catch {
      // A newer version already has its own retry schedule.
      const attempts = Number(doc.get("attempts") || 0) + 1;
      await doc.ref.update({ attempts, due: Date.now() + Math.min(600000, 5000 * 2 ** attempts) },
        { lastUpdateTime: doc.updateTime }).catch(() => {});
      console.warn("Invoice registry retry", doc.id);
    }
  }
}
