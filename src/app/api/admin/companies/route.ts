import { adminCompanyWallet } from "@/lib/merchant-wallet-store";
import { adminCryptoStatus } from "@/lib/admin-payment-status";
import { isAdmin, loginRequired } from "@/lib/admin-session";
import { getFirestoreInstance } from "@/lib/firestore";
import { NextRequest, NextResponse } from 'next/server';
import { getAllBrands, getBrandBySlug } from '@/lib/brand-storage';
import { getAllCompanyInvoices } from '@/lib/company-invoice-storage';
import { getAllCompanyCryptoInvoices } from '@/lib/crypto-invoice-storage';
import {
  hasMobileMoneyPaymentConfiguration,
} from '@/lib/payment-methods';

// Get all companies
export async function GET() {
  if (!await isAdmin()) return loginRequired();
  try {
    if (process.env.NEXT_PUBLIC_ZYRA_NEON_TEST === "1") {
      if (process.env.ZYRA_NEON_TEST !== "1") return new Response(null, {status:404});
      const {overviewQuery} = await import("@/db/admin-overview");
      const {readNeonOverview} = await import("@/lib/postgres");
      return NextResponse.json(await readNeonOverview(overviewQuery), {headers:{"Cache-Control":"private, no-store"}});
    }
    const brands = await getAllBrands();
    const companies = [];

    for (const brand of brands) {
      try {
        // Get company stats
        const [stats, wallet] = await Promise.all([
          getCompanyStats(brand.slug),
          adminCompanyWallet(brand.slug),
        ]);
        
        companies.push({
          id: brand.id,
          ownerVerified: wallet.ownerVerified,
          name: brand.name,
          slug: brand.slug,
          createdAt: brand.createdAt || new Date().toISOString(),
          lastActivity: stats.lastActivity,
          totalInvoices: stats.totalInvoices,
          totalRevenue: stats.totalRevenue,
          paymentMethods: {
            crypto: adminCryptoStatus(brand.payment, wallet.automatic).configured,
            mobileMoney: hasMobileMoneyPaymentConfiguration(brand.payment),
            cash: !!brand.payment?.cashEnabled,
          },
          whatsapp: {
            enabled: !!brand.whatsapp?.enabled
          },
          status: 'active' // Default to active
        });
      } catch (error) {
        console.error(`Error processing brand ${brand.slug}:`, error);
      }
    }

    return NextResponse.json(companies);
  } catch (error) {
    console.error('Error getting companies:', error);
    return NextResponse.json(
      { error: 'Failed to get companies' },
      { status: 500 }
    );
  }
}

// Create new company
export async function POST(request: NextRequest) {
  if (!await isAdmin()) return loginRequired();
  try {
    const body = await request.json();
    const { name, slug, description } = body;

    if (!name || !slug) {
      return NextResponse.json(
        { error: 'Name and slug are required' },
        { status: 400 }
      );
    }

    // Validate slug format
    if (typeof slug !== "string" || !/^[a-z0-9-]{1,100}$/.test(slug)) {
      return NextResponse.json(
        { error: 'Slug must contain only lowercase letters, numbers, and hyphens' },
        { status: 400 }
      );
    }

    // Check if company already exists
    const existing = await getBrandBySlug(slug);
    if (existing) {
      return NextResponse.json(
        { error: 'Company with this slug already exists' },
        { status: 409 }
      );
    }

    // Create default brand configuration
    const brandConfig = {
      id: slug,
      name: name,
      slug: slug,
      assets: {
        logo: {
          light: `/brands/${slug}/logo.png`,
          dark: `/brands/${slug}/logo.png`
        },
        favicon: `/brands/${slug}/favicon.ico`
      },
      meta: {
        title: `${name} Invoicing`,
        description: description || `Invoices and instant payments powered by Zyra`
      },
      payment: {
        receiver: "",
        paystackPublicKey: "",
        skipPayments: false,
        cashEnabled: false,
        mobileMoneyEnabled: false,
        cryptoEnabled: false,
      },
      whatsapp: {
        enabled: false,
        accessToken: "",
        phoneNumberId: "",
        verifyWebhook: false,
        webhookSecret: ""
      }
    };

    // Save brand to Firestore
    const now = new Date().toISOString();
    const savedBrand = { ...brandConfig, createdAt: now, updatedAt: now };
    const db = getFirestoreInstance();
    const created = await db.runTransaction(async tx => {
      if ((await tx.get(db.collection("companyOwnership").doc(slug))).exists) return false;
      tx.create(db.collection("brands").doc(slug), savedBrand);
      return true;
    });
    if (!created) return NextResponse.json({ error: "This company slug is reserved." }, { status: 409 });

    return NextResponse.json({
      success: true,
      company: {
        id: savedBrand.id,
        name: savedBrand.name,
        slug: savedBrand.slug,
        createdAt: savedBrand.createdAt || new Date().toISOString(),
        status: 'active'
      }
    });
  } catch (error) {
    console.error('Error creating company:', error);
    return NextResponse.json(
      { error: 'Failed to create company' },
      { status: 500 }
    );
  }
}

// Helper function to get company statistics
async function getCompanyStats(slug: string) {
  try {
    // Get mobile money invoices
    const mobileMoneyInvoices = await getAllCompanyInvoices(slug, { admin: true });
    
    // Get crypto invoices for this specific company
    const cryptoInvoices = await getCryptoInvoices(slug);
    
    const totalInvoices = mobileMoneyInvoices.length + cryptoInvoices.length;
    const totalRevenue = mobileMoneyInvoices.reduce((sum, invoice) => sum + parseFloat(invoice.amount || '0'), 0) +
                        cryptoInvoices.reduce((sum, invoice) => sum + (invoice.amountUsd || 0), 0);
    
    const lastActivity = [...mobileMoneyInvoices, ...cryptoInvoices]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]?.createdAt;

    return {
      totalInvoices,
      totalRevenue,
      lastActivity
    };
  } catch (error) {
    console.error(`Error getting stats for ${slug}:`, error);
    return {
      totalInvoices: 0,
      totalRevenue: 0,
      lastActivity: null
    };
  }
}

// Helper function to get crypto invoices for a specific company
async function getCryptoInvoices(slug: string) {
  try {
    const invoices = await getAllCompanyCryptoInvoices(slug);
    return invoices.map(invoice => ({
      id: invoice.id,
      amountUsd: invoice.priceUsd || 0,
      createdAt: invoice.createdAt,
      status: invoice.status,
      customerName: undefined
    }));
  } catch (error) {
    console.error(`Error getting crypto invoices for ${slug}:`, error);
    return [] as Array<{
      id: string;
      amountUsd: number;
      createdAt: string;
      status: string;
      customerName?: string;
    }>;
  }
}

// Delete a company
export async function DELETE(request: NextRequest) {
  if (!await isAdmin()) return loginRequired();
  try {
    const { searchParams } = new URL(request.url);
    const slug = searchParams.get('slug');

    if (!slug) {
      return NextResponse.json(
        { error: 'Company slug is required' },
        { status: 400 }
      );
    }

    // Check if company exists and delete from Firestore
    const { deleteBrand } = await import('@/lib/brand-storage');
    const deleted = await deleteBrand(slug);

    if (!deleted) {
      return NextResponse.json(
        { error: 'Company not found' },
        { status: 404 }
      );
    }

    // Note: Company invoices will remain in Firestore but can be cleaned up separately if needed
    // You may want to add a function to delete all company invoices when deleting a company

    return NextResponse.json({
      success: true,
      message: `Company ${slug} deleted successfully`
    });
  } catch (error) {
    console.error('Error deleting company:', error);
    return NextResponse.json(
      { error: 'Failed to delete company' },
      { status: 500 }
    );
  }
}
