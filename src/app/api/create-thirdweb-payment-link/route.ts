import { paymentOwner, blocked } from "@/lib/merchant/gate";
import { NextRequest, NextResponse } from "next/server";
import { getBrandBySlug } from "@/lib/brand-storage";
import { saveThirdwebPaymentLink } from "@/lib/payment-link-storage";
import { getThirdwebCurrency, getThirdwebNetwork } from "@/lib/thirdweb-payment-options";

function toTokenAtomic(amount: string, decimals: number): string | null {
  const fractionDigits = decimals;
  if (!/^\d+(?:\.\d+)?$/.test(amount)) return null;
  const [whole, fraction = ""] = amount.split(".");
  if (fraction.length > fractionDigits) return null;
  const atomic = BigInt(`${whole}${fraction.padEnd(fractionDigits, "0")}`);
  return atomic > BigInt(0) ? atomic.toString() : null;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const merchantOwner = await paymentOwner(request, body.companySlug, "thirdweb", body.merchantOwner);
    if (!merchantOwner) return blocked();
    const { title, description, amount, seller, companySlug, chainId, currencySymbol } = body as {
      title?: string;
      description?: string;
      amount?: string;
      seller?: string;
      companySlug?: string;
      chainId?: number;
      currencySymbol?: string;
    };

    if (!title?.trim() || typeof amount !== "string" || !seller ||
        typeof chainId !== "number" || typeof currencySymbol !== "string") {
      return NextResponse.json(
        { error: "title, amount, seller, chainId, and currencySymbol are required" },
        { status: 400 }
      );
    }

    if (!/^0x[a-fA-F0-9]{40}$/.test(seller)) {
      return NextResponse.json({ error: "seller must be an EVM address" }, { status: 400 });
    }

    if (seller.toLowerCase() !== merchantOwner) return blocked();
    const network = getThirdwebNetwork(chainId);
    const currency = getThirdwebCurrency(chainId, currencySymbol);
    if (!network || !currency) {
      return NextResponse.json({ error: "Unsupported receiving network or currency" }, { status: 400 });
    }

    const amountAtomic = toTokenAtomic(amount, currency.decimals);
    if (!amountAtomic) {
      return NextResponse.json(
        { error: `amount must be greater than zero with no more than ${currency.decimals} decimal places` },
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
      merchantOwner,
      paymentProvider: "thirdweb",
      title: title.trim(),
      ...(description?.trim() ? { description: description.trim() } : {}),
      link: `${baseUrl.replace(/\/$/, "")}/${id}`,
      receiver: seller,
      amount: amountAtomic,
      checkoutAmount: amount,
      amountAtomic,
      networkName: network.name,
      networkExplorerUrl: network.explorerUrl,
      destinationToken: {
        chainId: network.chain.id,
        ...(currency.address ? { address: currency.address } : {}),
        decimals: currency.decimals,
        symbol: currency.symbol,
        name: currency.name,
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
      {
        error: "Could not save the crypto invoice. Check Firebase Admin credentials and Firestore write permissions.",
      },
      { status: 500 }
    );
  }
}
