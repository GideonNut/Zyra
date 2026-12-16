import { personalReceiver } from "@/lib/merchant/gate";
import { sessionOwner } from "@/lib/merchant/session";
import { NextRequest, NextResponse } from "next/server";
import {
  listStellarPaymentLinks,
  listThirdwebPaymentLinks,
} from "@/lib/payment-link-storage";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const receiver = searchParams.get("receiver");
  const companySlug = searchParams.get("companySlug");
  const seller = searchParams.get("seller");

  if (!receiver && !companySlug && !seller) {
    return NextResponse.json(
      { error: "Receiver, seller address, or companySlug is required" },
      { status: 400 }
    );
  }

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

    const links = [...stellarLinks, ...thirdwebLinks].filter(link => companySlug || !link.companySlug).sort((a, b) =>
      (b.createdAt || "").localeCompare(a.createdAt || "")
    );

    return NextResponse.json({ data: links });
  } catch (error) {
    console.error("Error fetching payment links:", error);
    return NextResponse.json({ error: "Failed to fetch payment links" }, { status: 500 });
  }
}
