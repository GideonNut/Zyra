import { sessionOwner } from "@/lib/merchant/session";
import { NextRequest, NextResponse } from 'next/server';
import { getAllInvoices } from '@/lib/invoice-storage';
import { deleteCompanyInvoice, getCompanyInvoiceById } from '@/lib/company-invoice-storage';
import { deleteCompanyCryptoInvoice } from '@/lib/crypto-invoice-storage';
import { deleteThirdwebPaymentLink } from '@/lib/payment-link-storage';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const companySlug = searchParams.get('companySlug');
    
    // Try company-scoped invoice first if company slug is provided
    if (companySlug) {
      const companyInvoice = await getCompanyInvoiceById(id, companySlug);
      if (companyInvoice) {
        return NextResponse.json({ data: companyInvoice });
      }
    } else {
      // Try without company slug (for backward compatibility)
      const companyInvoice = await getCompanyInvoiceById(id);
      if (companyInvoice) {
        return NextResponse.json({ data: companyInvoice });
      }
    }
    
    // Fallback to old invoice storage (for backward compatibility)
    const invoices = await getAllInvoices();
    const invoice = invoices.find(inv => inv.id === id);
    
    if (!invoice) {
      return NextResponse.json(
        { error: 'Invoice not found' },
        { status: 404 }
      );
    }
    
    return NextResponse.json({ data: invoice });
  } catch (error) {
    console.error('Error fetching invoice:', error);
    return NextResponse.json(
      { error: 'Failed to fetch invoice' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const companySlug = searchParams.get('companySlug');
    const type = searchParams.get('type')?.toLowerCase();

    if (!companySlug || !await sessionOwner(request, companySlug)) return NextResponse.json({ error: "Merchant sign-in required." }, { status: 403 });
    if (type === 'crypto') {
      const deleted =
        (await deleteCompanyCryptoInvoice(id, companySlug ?? undefined)) ||
        (await deleteThirdwebPaymentLink(id, companySlug ?? undefined));
      if (!deleted) {
        return NextResponse.json({ error: 'Sale not found' }, { status: 404 });
      }
    } else {
      const deleted = await deleteCompanyInvoice(id, companySlug ?? undefined);
      if (!deleted) {
        return NextResponse.json({ error: 'Sale not found' }, { status: 404 });
      }
    }

    return NextResponse.json({ success: true, message: 'Sale deleted successfully' });
  } catch (error) {
    console.error('Error deleting invoice:', error);
    return NextResponse.json(
      { error: 'Failed to delete sale' },
      { status: 500 }
    );
  }
}
