import { NextRequest, NextResponse } from 'next/server';
import { saveCharge, validSignature } from "@/lib/invoice-registry/paystack";

export async function POST(request: NextRequest) {
  try {
    const body = await request.text();
    if (!validSignature(body, request.headers.get("x-paystack-signature"))) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }
    const event = JSON.parse(body);

    if (event.event === "charge.success" && event.data?.reference?.startsWith("zyra_")) {
      await saveCharge(event.data);
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('Error processing Paystack webhook:', error);
    return NextResponse.json(
      { error: 'Webhook processing failed' },
      { status: 500 }
    );
  }
}
