import { NextRequest, NextResponse } from "next/server";
import { listStellarPaymentLinks } from "@/lib/payment-link-storage";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const companySlug = searchParams.get("companySlug");
  const receiver = searchParams.get("receiver");

  try {
    const links = await listStellarPaymentLinks({
      companySlug: companySlug || undefined,
      receiver: receiver || undefined,
    });

    const paid = links
      .filter((link) => link.status === "paid")
      .map((link) => ({
        id: link.stellarTxHash || link.id,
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
