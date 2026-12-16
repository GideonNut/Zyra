import { checkoutAllowed, blocked } from "@/lib/merchant/gate";
import { NextRequest, NextResponse } from "next/server";
import { getFirestoreInstance, COLLECTIONS } from "@/lib/firestore";
import {
  getStellarPaymentLink,
  getThirdwebPaymentLink,
} from "@/lib/payment-link-storage";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const thirdwebLink = await getThirdwebPaymentLink(id);
    if (thirdwebLink) {
      if (!await checkoutAllowed(thirdwebLink, "thirdweb")) return blocked();
      return NextResponse.json({ data: thirdwebLink });
    }

    const link = await getStellarPaymentLink(id);
    if (!link) {
      return NextResponse.json({ error: "Payment link not found" }, { status: 404 });
    }

    if (!await checkoutAllowed(link, "stellar")) return blocked();
    let invoiceBreakdown: unknown;
    try {
      const db = getFirestoreInstance();
      const breakdownSnap = await db
        .collection(COLLECTIONS.PAYMENT_LINK_BREAKDOWN)
        .doc(id)
        .get();
      if (breakdownSnap.exists) {
        invoiceBreakdown = breakdownSnap.data();
      }
    } catch (mergeErr) {
      console.warn("payment-link GET: could not merge invoice breakdown:", mergeErr);
    }

    return NextResponse.json({
      data: {
        ...link,
        ...(invoiceBreakdown ? { invoiceBreakdown } : {}),
      },
    });
  } catch (error) {
    console.error("Error fetching payment link:", error);
    return NextResponse.json({ error: "Failed to fetch payment link" }, { status: 500 });
  }
}
