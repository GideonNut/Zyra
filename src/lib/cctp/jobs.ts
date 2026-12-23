import { burnPlan } from "./burn";
import { baseRpc, recoverBurn, type Intent } from "./recovery";
import {paymentStore} from "../../db/payment-jobs";
import { stage } from "../invoice-registry/queue";


import { live, type Order } from "./protocol";
import { prepareMint, relayer } from "./settle";

export const transfers = () => paymentStore().collection(live ? "cctpPublic" : "cctpTestnet");
type Job = Order & { hash: string; mint?: string; sentAt?: number; state: string; created: number };

async function confirmMint(job: Job & { mint: string }) {
  const ref = transfers().doc(job.id);
  const db = paymentStore();

  await db.runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    if (!current?.pending || current.mint !== job.mint) return;
    if (!job.id.startsWith("demo_")) {
      const {confirm}=await import("../../db/checkout");
      await confirm(tx.db,job.id,"cctp:test",job.mint,0,job);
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
  const claimedPoll = await paymentStore().runTransaction(async tx => {
    const ref = transfers().doc(job.id);
    const current = (await tx.get(ref)).data();
    if (!current?.pending || Number(current.nextCheck) > Date.now()) return false;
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
      const verified = await paymentStore().runTransaction(async tx => {
        const current = (await tx.get(ref)).data();
        if (current?.state !== "confirming" || current.attempt !== job.attempt) return;
        if (result.hash) {
          const next = { id: job.id, receiver: job.receiver, amount: job.amount, payer: job.payer, hash: result.hash,
            pending: true, state: "attesting", created: Number(current.created) };
          tx.set(ref, next);
          return next;
        }
        if (current.candidate !== job.candidate) return;
        if (result.review) {
          tx.update(ref, { pending: false, state: "review", hash: result.review });
        } else if (result.expired || result.reverted) {
          tx.update(ref, { pending: false, state: result.reverted ? "reverted" : "expired" });
        } else if (result.cursor !== undefined && result.cursor > Number(current.cursor)) {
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
  const claimed = await paymentStore().runTransaction(async tx => {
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
  const docs = await paymentStore().getAll(...ids.map(id => transfers().doc(id)));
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
  const store=paymentStore();
  let batch=await store.ready(transfers().id,cursor??"");
  if(cursor&&!batch.length)batch=await store.ready(transfers().id,"");
  let last: string | undefined;
  for (const doc of batch) {
    if (Date.now() >= deadline) return last ?? cursor;
    last = doc.id;
    try {
      await advance(doc.data() as Pending, deadline, true);
    } catch {
      console.warn("CCTP settlement pending retry", doc.id);
    }
  }
  return batch.length === 10 ? last : undefined;
}
