import { after } from "next/server";
import { paymentStore } from "@/db/payment-jobs";
import { transfers } from "@/lib/cctp/jobs";
import { enabled, queue, registryId } from "@/lib/invoice-registry/queue";
import { resumePayments } from "@/lib/payment-workers";
import { parseReferences, planResume } from "@/lib/settlement-refs";

export const maxDuration = 60;

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const refs = parseReferences(body?.refs);
  if (!refs) return new Response(null, { status: 400 });
  const ids =
    process.env.CCTP_ENABLED === "true"
      ? refs.filter(
          (id) =>
            id.startsWith("stl_") &&
            Array.isArray(body.watch) &&
            body.watch.includes(id),
        )
      : [];
  const online = refs.filter((id) => /^(tw|zyra)_[a-f0-9]{32}$/.test(id));
  if (online.length)
    after(async () => {
      const { retryOnline } = await import("@/db/online-payments");
      await retryOnline(Date.now() + 30000, online);
    });
  const registry = enabled() ? refs : [];
  if (!registry.length && !ids.length)
    return Response.json({ paid: [], done: refs });

  // Only inspect the requested public invoice references. Never accept payment
  // details from the dashboard or return other merchants' pending records.
  const db = paymentStore();
  const [jobs, proofs] = await Promise.all([
    ids.length ? db.getAll(...ids.map((id) => transfers().doc(id))) : [],
    registry.length
      ? db.getAll(...registry.map((ref) => queue().doc(registryId(ref))))
      : [],
  ]);
  const plan = planResume(
    refs,
    new Map(jobs.map((doc) => [doc.id, doc.data()])),
    new Map(proofs.map((doc, i) => [registry[i], doc.data()])),
    Date.now(),
  );
  if (plan.transfers.length || plan.registry.length) {
    after(() => resumePayments(plan.transfers, plan.registry));
  }
  return Response.json({ paid: plan.paid, done: plan.done });
}
