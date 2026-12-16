import { invoiceReceiver } from "@/lib/merchant/receiver";
import { invoiceOwner, blocked } from "@/lib/merchant/gate";
import { NextRequest, NextResponse } from "next/server";
import { saveCompanyCryptoInvoice } from "@/lib/crypto-invoice-storage";
import { savePaymentLinkMeta, saveStellarPaymentLink } from "@/lib/payment-link-storage";
import {
  getStellarNetwork,
  buildSep7PayUri,
  destinationTokenFromAsset,
  fromStroops,
  memoFromReference,
  type StellarAssetCode,
} from "@/lib/stellar";

type FeeBreakdownBody = {
  baseAmountWei: string;
  feeAmountWei: string;
  feePercentage?: number;
};

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const merchantOwner = await invoiceOwner(request, body.companySlug, body.merchantOwner);
    if (!merchantOwner) return blocked();
    const { title, description, intent, feeBreakdown, companySlug, asset } = body as {
      title: string;
      description?: string;
      intent: {
        receiver: string;
        amount: string;
      };
      feeBreakdown?: FeeBreakdownBody;
      companySlug?: string;
      asset?: StellarAssetCode;
    };

    const assetCode: StellarAssetCode = asset === "XLM" ? "XLM" : "USDC";

    if (!title || !intent?.amount) {
      return NextResponse.json(
        { error: "title and amount are required" },
        { status: 400 }
      );
    }

    if (typeof intent.amount !== "string" || !/^[1-9]\d{0,15}$/.test(intent.amount) ||
        !Number.isSafeInteger(Number(intent.amount))) {
      return NextResponse.json({ error: "Invalid Stellar amount" }, { status: 400 });
    }
    // A missing wallet must never cause a fallback to another merchant.
    const receiver = await invoiceReceiver(merchantOwner, companySlug, assetCode);
    if (receiver && intent.receiver && intent.receiver !== receiver) return blocked();

    const id = `stl_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin;
    const pageLink = `${baseUrl.replace(/\/$/, "")}/${id}`;
    const memo = memoFromReference(id);
    const destinationToken = destinationTokenFromAsset(assetCode);
    const stellarPayUri = receiver ? buildSep7PayUri({
      destination: receiver,
      amount: fromStroops(intent.amount),
      asset: assetCode,
      memo,
    }) : "";

    await saveStellarPaymentLink({
      merchantOwner,
      checkoutPending: true,
      stellarNetwork: getStellarNetwork(),
      id,
      title,
      ...(description ? { description } : {}),
      link: pageLink,
      stellarPayUri,
      receiver,
      amount: intent.amount,
      memo,
      asset: assetCode,
      destinationToken,
      companySlug: companySlug ?? null,
      status: "unpaid",
      createdAt: new Date().toISOString(),
    });

    await savePaymentLinkMeta(id, {
      companySlug: companySlug ?? null,
      ...(feeBreakdown?.baseAmountWei && feeBreakdown?.feeAmountWei
        ? {
            baseAmountWei: feeBreakdown.baseAmountWei,
            feeAmountWei: feeBreakdown.feeAmountWei,
            feePercentage: feeBreakdown.feePercentage ?? 3,
          }
        : {}),
    });

    if (companySlug) {
      await saveCompanyCryptoInvoice(companySlug, {
        paymentLinkId: id,
        title,
        ...(description ? { description } : {}),
        amount: intent.amount,
        receiver,
        destinationToken,
        status: "unpaid",
      });
    }

    return NextResponse.json({ id, link: pageLink, ready: Boolean(receiver) });
  } catch (error) {
    console.error("Error creating payment link:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
