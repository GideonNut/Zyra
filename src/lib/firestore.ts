import type { Firestore } from "firebase-admin/firestore";

// Retired routes fail closed. Only the offline, read-only migration tool can
// access Firestore. Never initialize an Admin SDK in the web application.
export function getFirestoreInstance(): Firestore {
  throw Error("Legacy storage is offline");
}

export const COLLECTIONS = {
  MOBILE_MONEY_INVOICES: "mobileMoneyInvoices",
  COMPANY_INVOICES: "companyInvoices",
  CRYPTO_INVOICES: "cryptoInvoices",
  BRANDS: "brands",
  COMPANY_ADDRESSES: "companyAddresses",
  /** Optional line items (base vs Zyra fee in wei) for customer invoice display; keyed by payment link id. */
  PAYMENT_LINK_BREAKDOWN: "paymentLinkBreakdown",
  STELLAR_REGISTRY: "stellarRegistry",
  STELLAR_PAYMENT_LINKS: "stellarPaymentLinks",
  THIRDWEB_PAYMENT_LINKS: "thirdwebPaymentLinks",
} as const;
