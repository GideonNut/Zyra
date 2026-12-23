import { NextRequest, NextResponse } from "next/server";
import { paystackId, verifyCharge } from "@/db/online-payments";
import { authenticatedEvent } from "@/lib/invoice-registry/paystack";

export async function POST(request: NextRequest) {
  try {
    const body = await request.text();
    if (!authenticatedEvent(body, request.headers)) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }
    const event = JSON.parse(body);

    const id = paystackId(event.data?.reference);
    if (event.event === "charge.success" && id) {
      if (!(await verifyCharge(id))) return new Response(null, { status: 503 });
    }

    return NextResponse.json({ received: true });
  } catch {
    console.error("Paystack verification unavailable");
    return NextResponse.json(
      { error: "Webhook processing failed" },
      { status: 500 },
    );
  }
}
