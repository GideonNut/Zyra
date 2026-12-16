import { paymentOwner, blocked, personalReceiver } from "@/lib/merchant/gate";
import { NextRequest, NextResponse } from "next/server";
import { saveCompanyCryptoInvoice } from "@/lib/crypto-invoice-storage";
import { savePaymentLinkMeta, saveStellarPaymentLink } from "@/lib/payment-link-storage";
import { getBrandBySlug } from "@/lib/brand-storage";
import { getStellarReceiver } from "@/lib/payment-methods";
import { companyTestnetReceiver } from "@/lib/merchant-wallet-store";
import { ready } from "@/lib/testnet-wallet";
import {
  getStellarNetwork,
  getUsdcIssuer,
  buildSep7PayUri,
  destinationTokenFromAsset,
  fromStroops,
  isStellarPublicKey,
  memoFromReference,
  StellarAssetCode,
} from "@/lib/stellar";

type FeeBreakdownBody = {
  baseAmountWei: string;
  feeAmountWei: string;
  feePercentage?: number;
};

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const merchantOwner = await paymentOwner(request, body.companySlug, "stellar", body.merchantOwner);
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

    if (!title || !intent?.receiver || !intent?.amount) {
      return NextResponse.json(
        { error: "title, receiver, and amount are required" },
        { status: 400 }
      );
    }

    if (typeof intent.amount !== "string" || !/^[1-9]\d{0,15}$/.test(intent.amount) ||
        !Number.isSafeInteger(Number(intent.amount))) {
      return NextResponse.json({ error: "Invalid Stellar amount" }, { status: 400 });
    }
    if (!isStellarPublicKey(intent.receiver)) {
      return NextResponse.json(
        { error: "Receiver must be a Stellar public key (G...)" },
        { status: 400 }
      );
    }

    if (!companySlug && intent.receiver !== await personalReceiver(merchantOwner)) return blocked();
    if (companySlug) {
      const brand = await getBrandBySlug(companySlug);
      const configuredReceiver = brand && (getStellarReceiver(brand.payment) || await companyTestnetReceiver(companySlug));
      if (!configuredReceiver) {
        return NextResponse.json(
          { error: "Crypto payments are not enabled for this company" },
          { status: 403 }
        );
      }
      if (configuredReceiver !== intent.receiver) {
        return NextResponse.json(
          { error: "Receiver does not match this company's Stellar address" },
          { status: 403 }
        );
      }
    }

    if (getStellarNetwork() === "testnet" && assetCode === "USDC" &&
        !(await ready(intent.receiver, getUsdcIssuer("testnet")))) {
      return NextResponse.json({ error: "The Stellar Testnet receiver needs an authorized USDC trustline." }, { status: 400 });
    }

    const id = `stl_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin;
    const pageLink = `${baseUrl.replace(/\/$/, "")}/${id}`;
    const memo = memoFromReference(id);
    const destinationToken = destinationTokenFromAsset(assetCode);
    const stellarPayUri = buildSep7PayUri({
      destination: intent.receiver,
      amount: fromStroops(intent.amount),
      asset: assetCode,
      memo,
    });

    await saveStellarPaymentLink({
      merchantOwner,
      stellarNetwork: getStellarNetwork(),
      id,
      title,
      description,
      link: pageLink,
      stellarPayUri,
      receiver: intent.receiver,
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
        description,
        amount: intent.amount,
        receiver: intent.receiver,
        destinationToken,
        status: "unpaid",
      });
    }

    return NextResponse.json({ id, link: pageLink, stellarPayUri, memo });
  } catch (error) {
    console.error("Error creating payment link:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
