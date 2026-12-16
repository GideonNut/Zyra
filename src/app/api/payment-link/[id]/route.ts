import { invoiceReceiver } from "@/lib/merchant/receiver";
import { checkoutAllowed, paused } from "@/lib/merchant/gate";
import { NextRequest, NextResponse } from "next/server";
import { getFirestoreInstance, COLLECTIONS } from "@/lib/firestore";
import {
  bindStellarReceiver, getStellarPaymentLink,
  getThirdwebPaymentLink,
} from "@/lib/payment-link-storage";

// New invoices can exist before verification. Record that checkout was
// authorized so later settlement can finish even if the merchant goes offline.
async function release(collection: string, id: string) {
  await getFirestoreInstance().collection(collection).doc(id).update({ checkoutPending: false });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const thirdwebLink = await getThirdwebPaymentLink(id);
    if (thirdwebLink) {
      if (!await checkoutAllowed(thirdwebLink, "thirdweb")) return paused(thirdwebLink.amount, thirdwebLink.destinationToken.symbol, thirdwebLink.destinationToken.decimals);
      if (thirdwebLink.checkoutPending) await release(COLLECTIONS.THIRDWEB_PAYMENT_LINKS, id);
      return NextResponse.json({ data: { ...thirdwebLink, checkoutPending: false } });
    }

    let link = await getStellarPaymentLink(id);
    if (!link) {
      return NextResponse.json({ error: "Payment link not found" }, { status: 404 });
    }

    const locked = paused(link.amount, link.asset, 7);
    if (!await checkoutAllowed(link, "stellar")) return locked;
    if (!link.receiver && link.merchantOwner) {
      const receiver = await invoiceReceiver(link.merchantOwner, link.companySlug, link.asset);
      if (!receiver) return locked;
      link = await bindStellarReceiver(id, receiver) ?? null;
    }
    if (!link?.receiver) return locked;
    if (link.checkoutPending) await release(COLLECTIONS.STELLAR_PAYMENT_LINKS, id);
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
        checkoutPending: false,
        ...(invoiceBreakdown ? { invoiceBreakdown } : {}),
      },
    });
  } catch (error) {
    console.error("Error fetching payment link:", error);
    return NextResponse.json({ error: "Failed to fetch payment link" }, { status: 500 });
  }
}
