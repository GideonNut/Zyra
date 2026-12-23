import { validReference } from "@/lib/settlement-refs";
import { after } from "next/server";
import { resumePayments } from "@/lib/payment-workers";
import { enabled, queue, registryId } from "@/lib/invoice-registry/queue";

export const maxDuration = 60;

export async function POST(request: Request) {
  return readProof(request, true);
}

export async function GET(request: Request) {
  return readProof(request, false);
}

async function readProof(request: Request, resume: boolean) {
  const ref = new URL(request.url).searchParams.get("reference");
  if (!enabled() || !validReference(ref)) {
    return Response.json(null, { status: 404 });
  }
  const doc = await queue().doc(registryId(ref)).get();
  const job = doc.data();
  if (!job) return Response.json(null, { status: 404 });
  if (resume && Number(job.due) <= Date.now()) after(() => resumePayments([], [ref]));
  const confirmed = job.state === "issued" || job.state === "settled";
  return Response.json({
    state: job.state === "review" ? "review" : confirmed ? job.state : "pending",
    issue: confirmed ? job.issueTx : undefined,
    settlement: job.state === "settled" ? job.settleTx : undefined,
  }, { headers: { "Cache-Control": "no-store" } });
}
