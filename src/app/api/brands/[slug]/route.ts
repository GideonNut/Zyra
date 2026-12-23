import { adminCompanyWallet } from "@/lib/merchant-wallet-store";
import { isAdmin, loginRequired } from "@/lib/admin-session";
import { NextResponse } from "next/server";
import { getBrandBySlug, saveBrand } from "@/lib/brand-storage";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const brand = await getBrandBySlug(slug);
    
    if (!brand) {
      return NextResponse.json({ error: "Brand not found" }, { status: 404 });
    }
    
    const admin = await isAdmin();
    const includeWallet = new URL(req.url).searchParams.get("includeWallet") === "1";
    if (includeWallet && !admin) return loginRequired();
    if (process.env.ZYRA_REHEARSAL_READS === "1" && brand.inventory?.items) {
      const { compare, inventory, enabled } = await import("@/db/rehearsal");
      if (enabled(slug)) {
        const owner = admin ? undefined : await (await import("@/lib/merchant/session")).sessionOwner(req, slug);
        const items = brand.inventory.items;
        if (admin || owner) brand.inventory.items = await compare(slug, owner ? { owner } : { admin: true },
          items, data => inventory(items, data), "products");
      }
    }
    if (includeWallet) {
      const { automatic } = await adminCompanyWallet(slug);
      return NextResponse.json({ brand, automatic }, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    if (!admin && brand.whatsapp) {
      brand.whatsapp = { enabled: Boolean(brand.whatsapp.enabled) };
    }
    return NextResponse.json(brand, {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Error fetching brand:", error);
    return NextResponse.json({ error: "Failed to read brand" }, { status: 500 });
  }
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  if (!await isAdmin()) return loginRequired();
  try {
    const body = await req.json();
    const { slug } = await params;
    
    const existing = await getBrandBySlug(slug);
    if (!existing) return NextResponse.json({ error: "Brand not found" }, { status: 404 });
    const brandData = {
      ...body,
      slug: slug,
      id: existing.id,
    };
    
    await saveBrand(brandData);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Error saving brand:", error);
    return NextResponse.json({ error: "Failed to save brand" }, { status: 500 });
  }
}
