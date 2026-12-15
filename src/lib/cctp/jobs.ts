import { burnPlan } from "./burn";
import { baseRpc, recoverBurn, type Intent } from "./recovery";
import { FieldPath } from "firebase-admin/firestore";
import { cryptoTerms, stage } from "../invoice-registry/queue";
import type { StellarPaymentLink } from "../payment-link-storage";
import { COLLECTIONS, getFirestoreInstance } from "../firestore";
import { live, type Order } from "./protocol";
import { prepareMint, relayer } from "./settle";

export const transfers = () => getFirestoreInstance().collection(live ? "cctpPublic" : "cctpTestnet");
type Job = Order & { hash: string; mint?: string; sentAt?: number; state: string; created: number };

async function confirmMint(job: Job & { mint: string }) {
  const ref = transfers().doc(job.id);
  const db = getFirestoreInstance();
  const paid = { status: "paid", paidAt: new Date().toISOString() };
  await db.runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    if (!current?.pending || current.mint !== job.mint) return;
    if (!job.id.startsWith("demo_")) {
      const link = db.collection(COLLECTIONS.STELLAR_PAYMENT_LINKS).doc(job.id);
      const invoice = (await tx.get(link)).data();
      if (invoice?.status !== "unpaid" || invoice.amount !== job.amount || invoice.receiver !== job.receiver) {
        tx.update(ref, { state: "review", pending: false });
        return;
      }
      const records = await tx.get(db.collection(COLLECTIONS.CRYPTO_INVOICES).where("paymentLinkId", "==", job.id));
      stage(tx, cryptoTerms(invoice as StellarPaymentLink), job.mint);
      tx.update(link, { ...paid, stellarTxHash: job.mint, cctpBurnHash: job.hash });
      for (const doc of records.docs) tx.update(doc.ref, paid);
    } else {
      stage(tx, {
        provider: "stellar:testnet", merchant: job.receiver, currency: "USDC",
        amount: job.amount, reference: job.id,
      }, job.mint);
    }
    tx.update(ref, { state: "settled", pending: false });
  });
}

type Pending = Job | (Order & Intent);

async function advance(job: Pending, deadline: number, drainBacklog = false) {
  // Throttle duplicate browser polls even when the previous lease has finished.
  const claimedPoll = await getFirestoreInstance().runTransaction(async tx => {
    const ref = transfers().doc(job.id);
    const current = (await tx.get(ref)).data();
    if (!current?.pending || current.nextCheck > Date.now()) return false;
    if ("attempt" in job) {
      if (current.state !== "confirming" || current.attempt !== job.attempt) return false;
    } else if (current.hash !== job.hash || current.mint !== job.mint) return false;
    tx.update(ref, { nextCheck: Date.now() + 6000 });
    return true;
  });
  if (!claimedPoll) return;
  const ref = transfers().doc(job.id);
  if ("attempt" in job) {
    const plan = await burnPlan(job);
    const rpc = baseRpc(plan.chainId);
    // The daily cron can catch up multiple batches. Commit each contiguous
    // range independently so a timeout cannot erase earlier progress.
    let cursor = job.cursor;
    for (let batch = 0; batch < (drainBacklog ? 10 : 1) && Date.now() < deadline; batch++) {
      const result = await recoverBurn(rpc, plan, { ...job, cursor }, deadline);
      const verified = await getFirestoreInstance().runTransaction(async tx => {
        const current = (await tx.get(ref)).data();
        if (current?.state !== "confirming" || current.attempt !== job.attempt) return;
        if (result.hash) {
          const next = { id: job.id, receiver: job.receiver, amount: job.amount, payer: job.payer, hash: result.hash,
            pending: true, state: "attesting", created: current.created };
          tx.set(ref, next);
          return next;
        }
        if (current.candidate !== job.candidate) return;
        if (result.review) {
          tx.update(ref, { pending: false, state: "review", hash: result.review });
        } else if (result.expired || result.reverted) {
          tx.update(ref, { pending: false, state: result.reverted ? "reverted" : "expired" });
        } else if (result.cursor !== undefined && result.cursor > current.cursor) {
          tx.update(ref, { cursor: result.cursor });
          return { cursor: result.cursor };
        }
      });
      if (!verified || Date.now() >= deadline) return;
      if (!("cursor" in verified)) return settle(verified);
      if (verified.cursor - cursor < 1000) return;
      cursor = verified.cursor;
    }
    return;
  }
  return settle(job);
}

async function settle(job: Job) {
  const ref = transfers().doc(job.id);
  const { server } = relayer();
  if (job.mint) {
    const outcome = await server.getTransaction(job.mint);
    if (outcome.status === "SUCCESS") {
      await confirmMint({ ...job, mint: job.mint });
      return;
    }
    if (outcome.status === "NOT_FOUND" && Date.now() - (job.sentAt || 0) < 160000) return;
  }
  const mint = await prepareMint(job, job.hash);
  if (!mint) return;
  // Persist the expected hash first so a restart after broadcast is recoverable.
  const claimed = await getFirestoreInstance().runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    if (!current?.pending || current.mint !== job.mint) return false;
    tx.update(ref, { state: "minting", mint: Buffer.from(mint.hash()).toString("hex"), sentAt: Date.now() });
    return true;
  });
  if (claimed) {
    const result = await server.sendTransaction(mint);
    if (result.status === "PENDING" || result.status === "DUPLICATE") {
      const outcome = await server.pollTransaction(result.hash, { attempts: 6 });
      if (outcome.status === "SUCCESS") {
        await confirmMint({ ...job, mint: result.hash });
      }
    }
  }
}

export async function advanceTransfers(ids: string[], deadline: number) {
  if (!ids.length) return;
  const docs = await getFirestoreInstance().getAll(...ids.map(id => transfers().doc(id)));
  for (const doc of docs) {
    if (Date.now() >= deadline) break;
    if (doc.get("pending") && doc.id === doc.get("id")) {
      try {
        await advance(doc.data() as Pending, deadline);
      } catch {
        console.warn("CCTP settlement pending retry", doc.id);
      }
    }
  }
}

// Rotate past slow attestations so they cannot monopolize every batch.
export async function drain(deadline: number, cursor?: string) {
  const query = transfers().where("pending", "==", true).orderBy(FieldPath.documentId()).limit(10);
  let batch = await (cursor ? query.startAfter(cursor) : query).get();
  if (cursor && batch.empty) batch = await query.get();
  let last: string | undefined;
  for (const doc of batch.docs) {
    if (Date.now() >= deadline) return last ?? cursor;
    last = doc.id;
    try {
      await advance(doc.data() as Pending, deadline, true);
    } catch {
      console.warn("CCTP settlement pending retry", doc.id);
    }
  }
  return batch.size === 10 ? last : undefined;
}
