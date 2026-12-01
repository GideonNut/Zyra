import type { Query } from "firebase-admin/firestore";
import { getFirestoreInstance, COLLECTIONS } from './firestore';

export interface PaymentLinkMeta {
  companySlug?: string | null;
  baseAmountWei?: string;
  feeAmountWei?: string;
  feePercentage?: number;
  createdAt: string;
}

export async function savePaymentLinkMeta(
  linkId: string,
  meta: Partial<Omit<PaymentLinkMeta, 'createdAt'>> & { createdAt?: string }
): Promise<void> {
  const db = getFirestoreInstance();
  await db.collection(COLLECTIONS.PAYMENT_LINK_BREAKDOWN).doc(linkId).set(
    {
      ...meta,
      createdAt: meta.createdAt ?? new Date().toISOString(),
    },
    { merge: true }
  );
}

export async function getPaymentLinkIdsForCompany(slug: string): Promise<string[]> {
  try {
    const db = getFirestoreInstance();
    const snapshot = await db
      .collection(COLLECTIONS.PAYMENT_LINK_BREAKDOWN)
      .where('companySlug', '==', slug)
      .get();

    return snapshot.docs.map((doc) => doc.id);
  } catch (error) {
    console.error('Error fetching payment link ids for company:', error);
    return [];
  }
}

export interface StellarPaymentLink {
  id: string;
  title: string;
  description?: string;
  link: string;
  stellarPayUri: string;
  receiver: string;
  amount: string;
  memo: string;
  asset: "XLM" | "USDC";
  destinationToken: {
    chainId: number;
    network: "stellar";
    address: string;
    decimals: number;
    symbol: string;
    name: string;
  };
  companySlug?: string | null;
  status: "paid" | "unpaid";
  paidAt?: string;
  stellarTxHash?: string;
  createdAt: string;
}

export async function saveStellarPaymentLink(link: StellarPaymentLink): Promise<void> {
  const db = getFirestoreInstance();
  await db.collection(COLLECTIONS.STELLAR_PAYMENT_LINKS).doc(link.id).set(link);
}

export async function getStellarPaymentLink(id: string): Promise<StellarPaymentLink | null> {
  const db = getFirestoreInstance();
  const snap = await db.collection(COLLECTIONS.STELLAR_PAYMENT_LINKS).doc(id).get();
  if (!snap.exists) return null;
  return snap.data() as StellarPaymentLink;
}

export async function listStellarPaymentLinks(opts: {
  companySlug?: string;
  receiver?: string;
}): Promise<StellarPaymentLink[]> {
  const db = getFirestoreInstance();
  let query: Query = db.collection(COLLECTIONS.STELLAR_PAYMENT_LINKS);

  if (opts.companySlug) {
    query = query.where("companySlug", "==", opts.companySlug);
  } else if (opts.receiver) {
    query = query.where("receiver", "==", opts.receiver);
  } else {
    return [];
  }

  const snapshot = await query.get();
  return snapshot.docs
    .map((doc) => doc.data() as StellarPaymentLink)
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
}

export async function markStellarPaymentLinkPaid(
  id: string,
  stellarTxHash: string
): Promise<void> {
  const db = getFirestoreInstance();
  await db.collection(COLLECTIONS.STELLAR_PAYMENT_LINKS).doc(id).update({
    status: "paid",
    paidAt: new Date().toISOString(),
    stellarTxHash,
  });
}

export async function getCompanySlugForPaymentLink(linkId: string): Promise<string | undefined> {
  try {
    const db = getFirestoreInstance();
    const doc = await db.collection(COLLECTIONS.PAYMENT_LINK_BREAKDOWN).doc(linkId).get();
    if (!doc.exists) return undefined;
    const data = doc.data() as PaymentLinkMeta | undefined;
    return data?.companySlug ?? undefined;
  } catch (error) {
    console.error('Error fetching company slug for payment link:', error);
    return undefined;
  }
}
