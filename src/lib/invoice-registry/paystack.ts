import { getStellarReceiver } from "../payment-methods";
import { whatsappService } from '../whatsapp-service';
import { getWhatsAppConfig } from '../whatsapp-config';
import { getBrandBySlug } from '../brand-storage';
import { generateReferenceHash } from "../transaction-hashes";
import { recordTransactionToRegistry } from "../transaction-recorder";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { COLLECTIONS, getFirestoreInstance } from "../firestore";
import { commitment, enabled, queue, registryId, stage, type Terms } from "./queue";

export function validSignature(body: string, signature: string | null) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret || !signature || !/^[a-f0-9]{128}$/i.test(signature)) return false;
  const expected = createHmac("sha512", secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

type Payment = {
  id: number | string;
  status: string;
  reference: string;
  amount: number;
  currency: string;
  fees?: number;
  domain: string;
  channel: string;
  customer?: { customer_code?: string };
  paid_at: string;
  metadata?: {
    payment_method?: string;
    company_slug?: string;
    merchant_owner?: string;
    customer_name?: string;
    description?: string;
    phone_number?: string;
    selectedItems?: unknown[];
  };
};

function terms(reference: string, amount: number, currency: string, merchant?: string): Terms {
  return { provider: "paystack", reference, merchant: merchant || "", currency, amount: String(amount) };
}

export async function issuePaystack(reference: string, amount: number, currency: string, merchant?: string) {
  if (!enabled()) return;
  const batch = getFirestoreInstance().batch();
  stage(batch, terms(reference, amount, currency, merchant));
  await batch.commit();
}

// Call only after verifying a Paystack response or authenticating the raw webhook.
export async function saveCharge(data: Payment) {
  const { reference, amount, currency, metadata, domain } = data;
  if (data.status !== "success" || !/^zyra_[a-z0-9_]+$/.test(reference) ||
      !Number.isSafeInteger(amount) || amount <= 0 || !/^[A-Z]{3}$/.test(currency) ||
      !/^\d+$/.test(String(data.id)) || domain !== (process.env.PAYSTACK_SECRET_KEY?.startsWith("sk_live_") ? "live" : "test")) {
    throw new Error("Invalid Paystack confirmation");
  }
  const companySlug = metadata?.company_slug || "";
  const invoice = terms(reference, amount, currency, companySlug);
  const paymentMethod = metadata?.payment_method === "card" || data.channel === "card" ? "card" : "mobile_money";
  const db = getFirestoreInstance();
  const id = "paystack_" + createHash("sha256").update(reference).digest("hex");
  const target = db.collection(companySlug ? COLLECTIONS.COMPANY_INVOICES : COLLECTIONS.MOBILE_MONEY_INVOICES).doc(id);
  const created = await db.runTransaction(async tx => {
    const existing = await tx.get(target);
    if (existing.exists) return false;
    const attempt = db.collection("paystackAttempts").doc(reference);
    const saved = (await tx.get(attempt)).data();
    if (saved?.payload && (saved.amount !== String(amount) || saved.currency !== currency ||
        saved.domain !== domain || saved.merchantOwner !== metadata?.merchant_owner ||
        (saved.companySlug || "") !== companySlug)) throw new Error("Invoice mismatch");
    if (enabled()) {
      const job = await tx.get(queue().doc(registryId(reference)));
      // Older checkouts may predate this registry. Only settle a matching issue.
      if (job.exists) {
        if (job.get("termsHash") !== commitment(invoice)) throw new Error("Paystack invoice mismatch");
        stage(tx, invoice, domain + ":" + data.id);
      }
    }
    if (saved) tx.update(attempt, { status: "paid" });
    tx.create(target, {
      ...(typeof data.fees === "number" && Number.isSafeInteger(data.fees) && data.fees >= 0 && data.fees <= amount ?
        { feeMinor: String(data.fees) } : {}),
      domain, id, reference, paymentMethod, amount: String(amount), currency,
      ...(metadata?.merchant_owner ? { merchantOwner: metadata.merchant_owner } : {}),
      ...(companySlug ? { companySlug } : {}),
      title: metadata?.customer_name || "Mobile Money Payment",
      description: metadata?.description || "Payment via Paystack - " + reference,
      customer: data.customer ?? {}, paid_at: data.paid_at, createdAt: new Date().toISOString(),
      metadata: {
        paystack_reference: reference, paystack_transaction_id: data.id,
        customer_name: metadata?.customer_name ?? null, phone_number: metadata?.phone_number ?? null,
        original_amount: amount / 100, original_currency: currency,
        selectedItems: Array.isArray(metadata?.selectedItems) ? metadata.selectedItems : [],
      },
    });
    return true;
  });
  if (!created) return false;
  await afterPayment(data, paymentMethod);
  return true;
}

async function afterPayment(data: Payment, paymentMethod: "mobile_money" | "card") {
  const brand = data.metadata?.company_slug
    ? await getBrandBySlug(data.metadata.company_slug).catch(() => null)
    : null;
  const name = data.metadata?.customer_name || "Customer";
  const timestamp = Math.floor(Date.parse(data.paid_at) / 1000);
  try {
    const result = await recordTransactionToRegistry({
      merchant: getStellarReceiver(brand?.payment) || "STELLAR_MOBILE_MONEY",
      payer: data.customer?.customer_code || "unknown",
      amount: BigInt(data.amount),
      token: data.currency,
      referenceHash: generateReferenceHash(data.reference, String(data.amount / 100), name, timestamp),
      paymentMethod,
      paymentReference: data.reference,
      customerName: name,
      description: data.metadata?.description,
    });
    if (!result.success) console.warn("Paystack transaction history write failed");
  } catch {
    console.warn("Paystack transaction history unavailable");
  }

  const phone = data.metadata?.phone_number;
  if (!phone) return;
  const args = [phone, name, (data.amount / 100).toFixed(2), data.currency, paymentMethod, data.reference] as const;
  try {
    const whatsapp = brand?.whatsapp;
    if (whatsapp?.enabled && whatsapp.accessToken && whatsapp.phoneNumberId) {
      await whatsappService.sendPaymentSuccessNotificationWithCredentials(whatsapp, ...args);
    } else if (getWhatsAppConfig().enabled && whatsappService.isConfigured()) {
      await whatsappService.sendPaymentSuccessNotification(...args);
    }
  } catch {
    console.warn("Payment notification failed");
  }
}
