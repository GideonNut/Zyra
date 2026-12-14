import { authorized } from "@/lib/payment-scheduler";
import { runPaymentWorkers } from "@/lib/payment-workers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!authorized(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return new Response(null, { status: 401, headers });
  }
  try {
    await runPaymentWorkers();
    return new Response(null, { status: 204, headers });
  } catch {
    console.error("Payment queue unavailable");
    return new Response(null, { status: 503, headers });
  }
}
