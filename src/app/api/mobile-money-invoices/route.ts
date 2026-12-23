import { getFirestoreInstance } from "@/lib/firestore";
import { sessionOwner } from "@/lib/merchant/session";
import { NextRequest, NextResponse } from 'next/server';
import { getAllCompanyInvoices } from '@/lib/company-invoice-storage';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const companySlug = searchParams.get('companySlug');
    
    const owner = await sessionOwner(request, companySlug || undefined);
    if (!owner) return NextResponse.json({ error: "Merchant sign-in required." }, { status: 403 });
    // Require company slug for isolation
    if (!companySlug) {
      // Return empty array if no company slug provided (for backward compatibility, but isolated)
      const rows = await getFirestoreInstance().collection("mobileMoneyInvoices").where("merchantOwner", "==", owner).get();
      return NextResponse.json({ invoices: rows.docs.map(row => row.data()) });
    }
    
    const invoices = await getAllCompanyInvoices(companySlug, { owner });
    return NextResponse.json({ invoices });
  } catch (error) {
    console.error('Error fetching mobile money invoices:', error);
    return NextResponse.json(
      { error: 'Failed to fetch invoices' },
      { status: 500 }
    );
  }
}
