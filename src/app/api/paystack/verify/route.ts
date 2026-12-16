import { NextRequest, NextResponse } from 'next/server';
import { getFirestoreInstance } from "@/lib/firestore";
import { saveCharge } from "@/lib/invoice-registry/paystack";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { reference } = body;

    if (typeof reference !== "string" || !/^zyra_[a-z0-9_]+$/.test(reference)) {
      return NextResponse.json(
        { error: 'Reference is required' },
        { status: 400 }
      );
    }

    // Verify payment with Paystack
    const paystackResponse = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
    });

    if (!paystackResponse.ok) {
      const errorData = await paystackResponse.json();
      console.error('Paystack verification failed:', errorData);
      return NextResponse.json(
        { error: 'Payment verification failed' },
        { status: paystackResponse.status }
      );
    }

    const data = await paystackResponse.json();

    if (data.status && data.data?.reference === reference && ["failed", "abandoned"].includes(data.data.status)) {
      const attempt = getFirestoreInstance().collection("paystackAttempts").doc(reference);
      await attempt.firestore.runTransaction(async tx => {
        const row = await tx.get(attempt);
        if (row.exists && row.get("status") !== "paid") tx.update(attempt, { status: "failed" });
      });
    }
    // Check if payment was successful
    if (data.status && data.data?.status === 'success' && data.data.reference === reference) {
      await saveCharge(data.data);
      return NextResponse.json({
        success: true,
        status: data.data.status,
        amount: data.data.amount,
        currency: data.data.currency,
        reference: data.data.reference,
        customer: data.data.customer,
        paid_at: data.data.paid_at,
        invoice_created: true,
      });
    } else {
      return NextResponse.json(
        { error: 'Payment not successful', status: data.data.status },
        { status: 400 }
      );
    }
  } catch (error) {
    console.error('Error verifying Paystack payment:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
