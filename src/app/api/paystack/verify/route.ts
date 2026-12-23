import { paystackId, verifyCharge } from "@/db/online-payments";
export async function POST(request: Request) {
  try {
    const id = paystackId((await request.json()).reference);
    if (!id) return new Response(null, { status: 400 });
    return Response.json({ success: await verifyCharge(id) });
  } catch {
    return Response.json({ success: false }, { status: 503 });
  }
}
