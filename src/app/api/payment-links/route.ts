import { NextRequest, NextResponse } from "next/server";
import { listStellarPaymentLinks } from "@/lib/payment-link-storage";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const receiver = searchParams.get("receiver");
  const companySlug = searchParams.get("companySlug");

  if (!receiver && !companySlug) {
    return NextResponse.json(
      { error: "Receiver address or companySlug is required" },
      { status: 400 }
    );
  }

  try {
    const links = await listStellarPaymentLinks({
      companySlug: companySlug || undefined,
      receiver: receiver || undefined,
    });

    return NextResponse.json({ data: links });
  } catch (error) {
    console.error("Error fetching payment links:", error);
    return NextResponse.json({ error: "Failed to fetch payment links" }, { status: 500 });
  }
}
