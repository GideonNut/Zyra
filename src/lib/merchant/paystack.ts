import { getFirestoreInstance } from "../firestore";
import { companyOwner } from "../company-ownership";
import { approved } from "./gate";
import { getBrandBySlug } from "../brand-storage";
import { hasMobileMoneyPaymentConfiguration } from "../payment-methods";

export async function startCheckout(payload: { reference: string }) {
  const response = await fetch("https://api.paystack.co/transaction/initialize", {
    method: "POST",
    headers: { Authorization: "Bearer " + process.env.PAYSTACK_SECRET_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12000),
  });
  const { status, data } = await response.json();
  if (!response.ok || !status || data?.reference !== payload.reference ||
      new URL(data.authorization_url).origin !== "https://checkout.paystack.com") throw Error("Checkout unavailable");
  return data;
}

// Only the server reads the stored payer details. A share link cannot change
// the amount, merchant, payment channel or destination.
export async function savedCheckout(reference: string, start = false) {
  if (!/^zyra_[a-f0-9]{32}$/.test(reference)) return;
  const ref = getFirestoreInstance().collection("paystackAttempts").doc(reference);
  const snapshot = await ref.get();
  const row = snapshot.data();
  if (!row?.payload || row.payload.reference !== reference) return;
  const { merchantOwner, companySlug, domain, amount, currency, status } = row;
  const summary = { amount: (Number(amount) / 100).toFixed(2), currency, paid: status === "paid" };
  if (summary.paid || domain !== (process.env.PAYSTACK_SECRET_KEY?.startsWith("sk_live_") ? "live" : "test") ||
      (companySlug && await companyOwner(companySlug) !== merchantOwner) ||
      !hasMobileMoneyPaymentConfiguration(companySlug ? (await getBrandBySlug(companySlug))?.payment : undefined) ||
      !await approved(merchantOwner, "paystack")) return { ...summary, available: false };
  if (!start) return { ...summary, available: true };
  if (row.checkout) return { ...summary, available: true, url: row.checkout as string };
  // Concurrent starts use the same unique provider reference.
  const checkout = await startCheckout(row.payload);
  await ref.update({ checkout: checkout.authorization_url, status: "pending" }, { lastUpdateTime: snapshot.updateTime });
  return { ...summary, available: true, url: checkout.authorization_url as string };
}
