import { buildSep7PayUri, fromStroops } from "./stellar";
import { cryptoTerms, stage } from "./invoice-registry/queue";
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
  stellarNetwork?: "testnet" | "public";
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
  merchantOwner?: string;
  checkoutPending?: boolean;
  status: "paid" | "unpaid";
  paidAt?: string;
  stellarTxHash?: string;
  createdAt: string;
}

export interface ThirdwebPaymentLink {
  id: string;
  paymentProvider: "thirdweb";
  title: string;
  description?: string;
  link: string;
  receiver: string;
  amount: string;
  checkoutAmount: string;
  amountAtomic: string;
  destinationToken: {
    chainId: number;
    address?: string;
    decimals: number;
    symbol: string;
    name: string;
  };
  networkName: string;
  networkExplorerUrl: string;
  companySlug?: string | null;
  merchantOwner?: string;
  checkoutPending?: boolean;
  status: "paid" | "unpaid";
  paidAt?: string;
  transactionHash?: string;
  createdAt: string;
}

export async function saveThirdwebPaymentLink(link: ThirdwebPaymentLink): Promise<void> {
  const db = getFirestoreInstance();
  const batch = db.batch();
  batch.create(db.collection(COLLECTIONS.THIRDWEB_PAYMENT_LINKS).doc(link.id), link);
  stage(batch, cryptoTerms(link));
  await batch.commit();
}

export async function getThirdwebPaymentLink(id: string): Promise<ThirdwebPaymentLink | null> {
  const db = getFirestoreInstance();
  const snap = await db.collection(COLLECTIONS.THIRDWEB_PAYMENT_LINKS).doc(id).get();
  if (!snap.exists) return null;
  return snap.data() as ThirdwebPaymentLink;
}

export async function listThirdwebPaymentLinks(opts: {
  companySlug?: string;
  seller?: string;
}): Promise<ThirdwebPaymentLink[]> {
  const db = getFirestoreInstance();
  let query: Query = db.collection(COLLECTIONS.THIRDWEB_PAYMENT_LINKS);

  if (opts.companySlug) {
    query = query.where("companySlug", "==", opts.companySlug);
  } else if (opts.seller) {
    query = query.where("receiver", "==", opts.seller);
  } else {
    return [];
  }

  const snapshot = await query.get();
  return snapshot.docs
    .map((doc) => doc.data() as ThirdwebPaymentLink)
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
}

export async function markThirdwebPaymentLinkPaid(
  id: string,
  transactionHash: string
): Promise<void> {
  const db = getFirestoreInstance();
  const ref = db.collection(COLLECTIONS.THIRDWEB_PAYMENT_LINKS).doc(id);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) {
      throw new Error("Thirdweb payment link not found");
    }

    const link = snapshot.data() as ThirdwebPaymentLink;
    if (link.status === "paid") return;
    const reusedTransaction = await transaction.get(
      db.collection(COLLECTIONS.THIRDWEB_PAYMENT_LINKS)
        .where("transactionHash", "==", transactionHash)
    );
    if (reusedTransaction.docs.some((doc) => doc.id !== id)) {
      throw new Error("Transaction has already been applied to another invoice");
    }

    stage(transaction, cryptoTerms(link), transactionHash.toLowerCase());
    transaction.update(ref, {
      status: "paid",
      paidAt: new Date().toISOString(),
      transactionHash,
    });
  });
}

export async function deleteThirdwebPaymentLink(id: string, companySlug?: string): Promise<boolean> {
  const db = getFirestoreInstance();
  const ref = db.collection(COLLECTIONS.THIRDWEB_PAYMENT_LINKS).doc(id);
  const snapshot = await ref.get();
  if (!snapshot.exists) return false;
  const link = snapshot.data() as ThirdwebPaymentLink;
  if (companySlug && link.companySlug !== companySlug) return false;
  await ref.delete();
  return true;
}

export async function saveStellarPaymentLink(link: StellarPaymentLink): Promise<void> {
  const db = getFirestoreInstance();
  const batch = db.batch();
  batch.create(db.collection(COLLECTIONS.STELLAR_PAYMENT_LINKS).doc(link.id), link);
  if (link.receiver) stage(batch, cryptoTerms(link));
  await batch.commit();
}

// Pin the first ready destination once, together with its registry commitment.
export async function bindStellarReceiver(id: string, receiver: string) {
  const db = getFirestoreInstance();
  const ref = db.collection(COLLECTIONS.STELLAR_PAYMENT_LINKS).doc(id);
  return db.runTransaction(async tx => {
    const link = (await tx.get(ref)).data() as StellarPaymentLink | undefined;
    if (!link || link.receiver || link.status !== "unpaid") return link;
    const copies = await tx.get(db.collection(COLLECTIONS.CRYPTO_INVOICES).where("paymentLinkId", "==", id));
    const stellarPayUri = buildSep7PayUri({
      destination: receiver, memo: link.memo, amount: fromStroops(link.amount), asset: link.asset,
    });
    tx.update(ref, { receiver, stellarPayUri });
    for (const copy of copies.docs) tx.update(copy.ref, { receiver });
    const bound = { ...link, receiver, stellarPayUri };
    stage(tx, cryptoTerms(bound));
    return bound;
  });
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
  owner?: string;
}): Promise<StellarPaymentLink[]> {
  const db = getFirestoreInstance();
  let query: Query = db.collection(COLLECTIONS.STELLAR_PAYMENT_LINKS);

  if (opts.companySlug) {
    query = query.where("companySlug", "==", opts.companySlug);
  } else if (opts.owner) {
    query = query.where("merchantOwner", "==", opts.owner);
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
  link: StellarPaymentLink,
  stellarTxHash: string
): Promise<boolean> {
  const db = getFirestoreInstance();
  const ref = db.collection(COLLECTIONS.STELLAR_PAYMENT_LINKS).doc(link.id);
  return db.runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    if (!current || current.status !== "unpaid" || current.receiver !== link.receiver ||
        current.memo !== link.memo || current.amount !== link.amount || current.asset !== link.asset) {
      return false;
    }
    tx.update(ref, { status: "paid", paidAt: new Date().toISOString(), stellarTxHash });
    stage(tx, cryptoTerms(link), stellarTxHash);
    return true;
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
