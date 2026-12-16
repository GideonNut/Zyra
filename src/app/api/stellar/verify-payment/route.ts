import { NextRequest, NextResponse } from "next/server";
import { getStellarPaymentLink, markStellarPaymentLinkPaid } from "@/lib/payment-link-storage";
import { findMatchingStellarPayment } from "@/lib/stellar-horizon";
import { updateCryptoInvoiceStatus } from "@/lib/crypto-invoice-storage";
import { generateCryptoReferenceHash } from "@/lib/transaction-hashes";
import { recordTransactionToRegistry } from "@/lib/transaction-recorder";
import { saveInvoice } from "@/lib/invoice-storage";
import { saveCompanyInvoice } from "@/lib/company-invoice-storage";
import { getCompanySlugForPaymentLink } from "@/lib/payment-link-storage";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const id = body.id as string | undefined;
    if (!id) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }

    const link = await getStellarPaymentLink(id);
    if (!link) {
      return NextResponse.json({ error: "Payment link not found" }, { status: 404 });
    }

    if (link.checkoutPending) return NextResponse.json({ paid: false }, { status: 403 });
    if (link.status === "paid") {
      return NextResponse.json({
        paid: true,
        stellarTxHash: link.stellarTxHash,
      });
    }

    if (!link.receiver) return NextResponse.json({ paid: false });
    const match = await findMatchingStellarPayment({
      destination: link.receiver,
      memo: link.memo,
      amountStroops: link.amount,
      asset: link.asset,
    });

    if (!match) {
      return NextResponse.json({ paid: false });
    }

    if (!await markStellarPaymentLinkPaid(link, match.hash)) {
      const latest = await getStellarPaymentLink(id);
      return NextResponse.json({ paid: latest?.status === "paid", stellarTxHash: latest?.stellarTxHash });
    }
    await updateCryptoInvoiceStatus(id, "paid", new Date().toISOString());

    const referenceHash = generateCryptoReferenceHash(
      match.hash,
      link.receiver,
      link.amount,
      link.destinationToken.address,
      Math.floor(Date.now() / 1000)
    );

    const registryRecord = await recordTransactionToRegistry({
      merchant: link.receiver,
      payer: match.from,
      amount: BigInt(link.amount),
      token: link.destinationToken.address,
      referenceHash,
      paymentMethod: "crypto",
      paymentReference: match.hash,
      customerName: link.title,
      description: link.description,
    });

    const companySlug = link.companySlug || (await getCompanySlugForPaymentLink(id));
    const invoiceData = {
      title: link.title,
      description: link.description || `Stellar payment - ${match.hash}`,
      amount: link.amount,
      currency: link.asset,
      paymentMethod: "crypto" as const,
      reference: match.hash,
      customer: { payer: match.from },
      paid_at: new Date().toISOString(),
      metadata: {
        stellar_tx_hash: match.hash,
        payer: match.from,
        receiver: link.receiver,
        token: link.asset,
        registry_hash: registryRecord.hash,
      },
    };

    await saveInvoice(invoiceData);
    if (companySlug) {
      await saveCompanyInvoice(companySlug, invoiceData);
    }

    return NextResponse.json({
      paid: true,
      stellarTxHash: match.hash,
      registryHash: registryRecord.hash,
    });
  } catch (error) {
    console.error("Error verifying Stellar payment:", error);
    return NextResponse.json({ error: "Failed to verify payment" }, { status: 500 });
  }
}
