import { personalReceiver } from "@/lib/merchant/gate";
import { sessionOwner } from "@/lib/merchant/session";
import { NextRequest, NextResponse } from "next/server";
import {
  listStellarPaymentLinks,
  listThirdwebPaymentLinks,
} from "@/lib/payment-link-storage";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const companySlug = searchParams.get("companySlug");
  const receiver = searchParams.get("receiver");
  const seller = searchParams.get("seller");

  try {
    const owner = await sessionOwner(request, companySlug);
    if (!owner || (!companySlug && ((seller && seller.toLowerCase() !== owner) ||
        (receiver && receiver !== await personalReceiver(owner))))) return NextResponse.json({ error: "Merchant sign-in required." }, { status: 403 });
    const [stellarLinks, thirdwebLinks] = await Promise.all([
      receiver || companySlug
        ? listStellarPaymentLinks({
            companySlug: companySlug || undefined,
            receiver: receiver || undefined,
          })
        : Promise.resolve([]),
      seller || companySlug
        ? listThirdwebPaymentLinks({
            companySlug: companySlug || undefined,
            seller: seller || undefined,
          })
        : Promise.resolve([]),
    ]);
    const links = [...stellarLinks, ...thirdwebLinks].filter(link => companySlug || !link.companySlug);

    const paid = links
      .filter((link) => link.status === "paid")
      .map((link) => ({
        id: ("paymentProvider" in link ? link.transactionHash : link.stellarTxHash) || link.id,
        paymentLinkId: link.id,
        status: "completed",
        amount: link.amount,
        createdAt: link.paidAt || link.createdAt,
      }));

    return NextResponse.json({ data: paid });
  } catch (error) {
    console.error("Error fetching payments:", error);
    return NextResponse.json({ error: "Failed to fetch payments" }, { status: 500 });
  }
}
