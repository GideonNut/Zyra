import { getFirestoreInstance, COLLECTIONS } from './firestore';

export interface CompanyCashInvoice {
  id: string;
  title: string;
  description: string;
  amount: string;
  currency: string;
  paymentMethod: 'cash';
  reference: string;
  customer: Record<string, unknown>;
  paid_at: string;
  createdAt: string;
  metadata: Record<string, unknown>;
  companySlug: string;
}

export interface CompanyMobileMoneyInvoice {
  id: string;
  title: string;
  description: string;
  amount: string;
  currency: string;
  paymentMethod: 'mobile_money' | 'card';
  reference: string;
  customer: Record<string, unknown>;
  paid_at: string;
  createdAt: string;
  metadata: Record<string, unknown>;
  companySlug: string;
}

export interface CompanyCryptoInvoice {
  id: string;
  title: string;
  description: string;
  amount: string;
  currency: string;
  paymentMethod: 'crypto';
  reference: string;
  customer: Record<string, unknown>;
  paid_at: string;
  createdAt: string;
  metadata: Record<string, unknown>;
  companySlug: string;
}

export type CompanyInvoice = CompanyMobileMoneyInvoice | CompanyCryptoInvoice | CompanyCashInvoice;

export async function getAllCompanyInvoices(slug: string, actor?: import("../db/rehearsal").Actor): Promise<CompanyInvoice[]> {
  try {
    const db = getFirestoreInstance();
    const snapshot = await db.collection(COLLECTIONS.COMPANY_INVOICES)
      .where('companySlug', '==', slug)
      .get();

    const invoices = snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data(),
    })) as CompanyInvoice[];

    invoices.sort((a, b) => {
      const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return bTime - aTime;
    });
    if (actor && process.env.ZYRA_REHEARSAL_READS === "1") {
      const { compare, receipts } = await import("../db/rehearsal");
      return compare(slug, actor, invoices, data => receipts(slug, invoices, data), "receipts");
    }
    return invoices;
  } catch (error) {
    console.error('Error fetching company invoices from Firestore:', error);
    return [];
  }
}

export async function getCompanyInvoiceById(id: string, slug?: string): Promise<CompanyInvoice | null> {
  try {
    const db = getFirestoreInstance();
    const doc = await db.collection(COLLECTIONS.COMPANY_INVOICES).doc(id).get();
    
    if (!doc.exists) {
      return null;
    }
    
    const invoice = { id: doc.id, ...doc.data() } as CompanyInvoice;
    
    // If slug is provided, verify it matches the invoice's company slug
    if (slug && invoice.companySlug !== slug) {
      return null; // Invoice belongs to a different company
    }
    
    return invoice;
  } catch (error) {
    console.error('Error fetching company invoice by ID from Firestore:', error);
    return null;
  }
}

export async function saveCompanyInvoice(slug: string, invoice: Omit<CompanyInvoice, 'id' | 'createdAt' | 'companySlug'>): Promise<CompanyInvoice> {
  try {
    const db = getFirestoreInstance();
    const prefix =
      invoice.paymentMethod === 'crypto'
        ? 'crypto'
        : invoice.paymentMethod === 'cash'
          ? 'cash'
          : invoice.paymentMethod;
    const id = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const createdAt = new Date().toISOString();
    
    let full: CompanyInvoice;
    if (invoice.paymentMethod === 'crypto') {
      full = {
        ...invoice,
        id,
        createdAt,
        companySlug: slug,
      } as CompanyCryptoInvoice;
    } else if (invoice.paymentMethod === 'cash') {
      full = {
        ...invoice,
        id,
        createdAt,
        companySlug: slug,
      } as CompanyCashInvoice;
    } else {
      full = {
        ...invoice,
        id,
        createdAt,
        companySlug: slug,
      } as CompanyMobileMoneyInvoice;
    }
    
    await db.collection(COLLECTIONS.COMPANY_INVOICES).doc(id).set(full);
    
    return full;
  } catch (error) {
    console.error('Error saving company invoice to Firestore:', error);
    throw new Error('Failed to save company invoice');
  }
}

export async function deleteCompanyInvoice(id: string, slug?: string): Promise<boolean> {
  try {
    const db = getFirestoreInstance();
    const docRef = db.collection(COLLECTIONS.COMPANY_INVOICES).doc(id);
    const doc = await docRef.get();

    if (!doc.exists) {
      return false;
    }

    const data = doc.data() as CompanyInvoice | undefined;
    if (slug && data?.companySlug !== slug) {
      return false;
    }

    await docRef.delete();
    return true;
  } catch (error) {
    console.error('Error deleting company invoice from Firestore:', error);
    return false;
  }
}
