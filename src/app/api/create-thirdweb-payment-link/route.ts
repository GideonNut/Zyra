import { NextRequest, NextResponse } from "next/server";
import { getBrandBySlug } from "@/lib/brand-storage";
import { saveThirdwebPaymentLink } from "@/lib/payment-link-storage";

const BASE_USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

function toUsdcAtomic(amount: string): string | null {
  if (!/^\d+(?:\.\d{1,6})?$/.test(amount)) return null;
  const [whole, fraction = ""] = amount.split(".");
  const atomic = BigInt(`${whole}${fraction.padEnd(6, "0")}`);
  return atomic > BigInt(0) ? atomic.toString() : null;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { title, description, amount, seller, companySlug } = body as {
      title?: string;
      description?: string;
      amount?: string;
      seller?: string;
      companySlug?: string;
    };

    if (!title?.trim() || typeof amount !== "string" || !seller) {
      return NextResponse.json(
        { error: "title, amount, and seller are required" },
        { status: 400 }
      );
    }

    if (!/^0x[a-fA-F0-9]{40}$/.test(seller)) {
      return NextResponse.json({ error: "seller must be an EVM address" }, { status: 400 });
    }

    const amountAtomic = toUsdcAtomic(amount);
    if (!amountAtomic) {
      return NextResponse.json(
        { error: "amount must be greater than zero with no more than 6 decimal places" },
        { status: 400 }
      );
    }

    if (companySlug && !(await getBrandBySlug(companySlug))) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const id = `tw_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const baseUrl =
      process.env.NEXT_PUBLIC_BASE_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      new URL(request.url).origin;
    const link: Parameters<typeof saveThirdwebPaymentLink>[0] = {
      id,
      paymentProvider: "thirdweb",
      title: title.trim(),
      description: description?.trim() || undefined,
      link: `${baseUrl.replace(/\/$/, "")}/${id}`,
      receiver: seller,
      amount: amountAtomic,
      checkoutAmount: amount,
      amountAtomic,
      destinationToken: {
        chainId: 8453,
        address: BASE_USDC_ADDRESS,
        decimals: 6,
        symbol: "USDC",
        name: "USD Coin",
      },
      companySlug: companySlug ?? null,
      status: "unpaid",
      createdAt: new Date().toISOString(),
    };

    await saveThirdwebPaymentLink(link);
    return NextResponse.json({ success: true, id, link: link.link });
  } catch (error) {
    console.error("Error creating Thirdweb payment link:", error);
    return NextResponse.json(
      { error: "Failed to create Thirdweb payment link" },
      { status: 500 }
    );
  }
}
