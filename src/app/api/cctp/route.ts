import { randomUUID } from "node:crypto";
import {
  baseRpc,
  head,
  intentAction,
  recoveryMs,
  validHash,
  verifyBurn,
} from "@/lib/cctp/recovery";
import { after } from "next/server";
import { resumePayments } from "@/lib/payment-workers";
import { checkout } from "@/db/checkout";

import { burnPlan } from "@/lib/cctp/burn";
import { live, Order } from "@/lib/cctp/protocol";
import { transfers } from "@/lib/cctp/jobs";
import { preflight } from "@/lib/cctp/settle";

export const maxDuration = 60;

async function getOrder(
  id: string,
  newPayment: boolean,
): Promise<Order | null> {
  if (
    !live &&
    /^demo_[a-f0-9-]{36}$/.test(id) &&
    process.env.CCTP_TESTNET_RECEIVER
  ) {
    return {
      id,
      receiver: process.env.CCTP_TESTNET_RECEIVER,
      amount: "10000000",
    };
  }
  if (!/^stl_[a-z0-9_]{1,80}$/.test(id)) return null;
  if (live) return null;
  const link = await checkout(id, newPayment);
  if (
    link?.provider !== "cctp:test" ||
    !link.receiver ||
    link.paid ||
    (newPayment && !link.available)
  )
    return null;
  return { id, amount: link.amount, receiver: link.receiver };
}

export async function POST(request: Request) {
  const fail = (error: string, status = 400) =>
    Response.json({ error }, { status });
  if (process.env.CCTP_ENABLED !== "true")
    return fail("CCTP is disabled.", 404);
  const body = await request.json().catch(() => null);
  const { id, hash, action, payer, attempt } = body ?? {};
  if (typeof id !== "string" || !/^(demo|stl)_[a-z0-9_-]{1,80}$/.test(id))
    return fail("Invalid invoice.");
  try {
    const ref = transfers().doc(id);
    const snapshot = await ref.get();
    const job = snapshot.data();
    if (job?.state === "confirming") {
      const owns = typeof attempt === "string" && job.attempt === attempt;
      if (intentAction(job, action, attempt, hash)) {
        const cancelled = await ref.store.runTransaction(async (tx) => {
          const current = (await tx.get(ref)).data();
          if (!current) return false;
          const patch = intentAction(current, action, attempt, hash);
          if (!patch) return false;
          tx.update(ref, patch);
          return action === "cancel";
        });
        if (cancelled) return Response.json({ state: "open" });
      }
      if (!(Number(job.nextCheck) > Date.now())) after(() => resumePayments([id], []));
      return Response.json({
        state: "confirming",
        hash: owns ? job.candidate : undefined,
        submitted: Boolean(job.candidate),
        checkUntil: Number(job.created) + recoveryMs,
      });
    }
    if (job && !["expired", "cancelled", "reverted"].includes(String(job.state))) {
      if (
        job.pending &&
        !(Number(job.nextCheck) > Date.now()) &&
        (action === "status" || action === "submit")
      ) {
        after(() => resumePayments([id], []));
      }
      return Response.json({
        state: job.state,
        hash: job.hash,
        mint: job.mint,
      });
    }
    if (
      job?.state === "reverted" &&
      action === "submit" &&
      hash === job.candidate
    ) {
      return Response.json({ state: "reverted" });
    }
    if (action === "status") {
      return Response.json({
        state:
          job?.state === "expired" || job?.state === "reverted"
            ? job.state
            : "open",
      });
    }
    const order = await getOrder(id, action === "quote" || action === "intent");
    if (!order)
      return fail("This invoice is unavailable or already paid.", 409);
    const plan = await burnPlan(order);
    if (action === "quote") {
      await preflight(order);
      return Response.json({
        state: "ready",
        receiver: order.receiver,
        ...plan,
      });
    }
    const rpc = baseRpc(plan.chainId);
    if (action === "intent") {
      if (typeof payer !== "string" || !/^0x[0-9a-f]{40}$/i.test(payer))
        return fail("Invalid payer.");
      // Simulate the exact burn after approval, before reserving the invoice.
      const [startBlock] = await Promise.all([
        head(rpc),
        rpc("eth_call", [
          { from: payer, to: plan.messenger, data: plan.data },
          "latest",
        ]),
        preflight(order),
      ]);
      const token = randomUUID();
      const intent = {
        ...order,
        state: "confirming",
        payer: payer.toLowerCase(),
        attempt: token,
        pending: true,
        created: Date.now(),
        startBlock,
        cursor: startBlock,
      };
      // An exclusive reservation prevents two checkouts receiving permission to sign.
      const reserved = await ref.store.runTransaction(async (tx) => {
        const current = await tx.get(ref);
        if (
          current.exists !== snapshot.exists ||
          (current.exists && !current.updateTime!.isEqual(snapshot.updateTime!))
        )
          return false;
        tx.set(ref, intent);
        return true;
      });
      if (!reserved)
        return fail("Payment already in progress. Refresh this page.", 409);
      return Response.json({
        state: "reserved",
        attempt: token,
        data: plan.data,
      });
    }
    // Compatibility with hashes saved before intents were introduced.
    if (action !== "submit" || !validHash(hash))
      return fail("Invalid Base transaction.");
    const state = await verifyBurn(rpc, plan, hash);
    if (state === "pending")
      return Response.json({ state: "confirming", hash });
    if (state === "reverted") return Response.json({ state: "reverted" });
    if (state !== "verified") return fail("Burn does not match this invoice.");
    await ref.store.runTransaction(async (tx) => {
      const current = await tx.get(ref);
      if (
        current.exists !== snapshot.exists ||
        (current.exists && !current.updateTime!.isEqual(snapshot.updateTime!))
      )
        throw new Error("Invoice changed");
      tx.set(ref, {
        ...order,
        hash,
        pending: true,
        state: "attesting",
        created: Date.now(),
      });
    });
    after(() => resumePayments([id], []));
    return Response.json({ state: "attesting", hash });
  } catch {
    return fail(
      action === "quote" || action === "intent"
        ? "Transfer unavailable. Check USDC approval, balance, Stellar trustline and relayer."
        : "Unable to check settlement. Retry with the same transaction.",
      503,
    );
  }
}
