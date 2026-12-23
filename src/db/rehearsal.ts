import { neon } from "@neondatabase/serverless";
import type { Brand } from "../lib/brand-storage";
import type { CompanyInvoice } from "../lib/company-invoice-storage";

export const target = "br-polished-star-boxmgtss";
const host = "ep-snowy-bonus-boklelqz.c-11.us-east-2.aws.neon.tech";
export type Actor = { admin: true } | { owner: string };
type Receipt = { id: string; reference: string; units: string; paid: string };
type Product = {
  id: string;
  name: string;
  price: string;
  cost: string | null;
  quantity: string;
};
type Projection = "receipts" | "products" | "both";
const comparisonLimit = 500;
type Snapshot = { receipts: Receipt[]; products: Product[] };

export function enabled(slug: string, env = process.env) {
  return (
    env.NODE_ENV !== "production" &&
    !env.VERCEL &&
    env.ZYRA_REHEARSAL_READS === "1" &&
    ["paintbus", "rices", "joseph-nana-yaw-nketia"].includes(slug)
  );
}

export function connection(raw: string) {
  const url = new URL(raw);
  if (
    !["postgresql:", "postgres:"].includes(url.protocol) ||
    ![host, host.replace(".", "-pooler.")].includes(url.hostname) ||
    url.port ||
    url.pathname !== "/neondb" ||
    url.searchParams.has("host") ||
    url.searchParams.has("options")
  )
    throw Error("Expected rehearsal endpoint");
  return neon(raw, {
    fetchOptions: {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    },
  });
}

// Only called after the route's existing authorization. Limit rows to a single
// test book and require the verified Thirdweb identity for merchant requests.
export async function snapshot(
  slug: string,
  actor: Actor,
  projection: Projection = "both",
): Promise<Snapshot | null> {
  if (!enabled(slug)) return null;
  const admin = "admin" in actor && actor.admin === true;
  const owner = "owner" in actor ? actor.owner : null;
  if (!admin && (slug === "paintbus" || !owner)) return null;
  const sql = connection(process.env.ZYRA_REHEARSAL_DATABASE_URL ?? "");
  const [rows] = await sql.transaction(
    [
      sql`
  select
   coalesce((select jsonb_agg(entry) from (select jsonb_build_object(
     'id',substr(m.source_path,length('companyInvoices/')+1),
     'reference',i.reference,'units',p.amount::text,'paid',p.confirmed_at) as entry
    from zyra.invoices i join zyra.payments p on p.invoice_id=i.id
    join zyra.sales s on s.invoice_id=i.id
    join zyra.import_map m on m.target_table='invoices' and m.target_key=i.id::text
    where ${projection !== "products"}::boolean and i.book_id=b.id and m.source_path like 'companyInvoices/%'
    and i.asset='GHS' and i.method='cash' and p.tender='cash'
    and p.state='confirmed' and p.amount=i.amount and p.provider='manual:test'
    and i.cancelled_at is null limit ${comparisonLimit + 1}) limited),'[]') as receipts,
   coalesce((select jsonb_agg(entry) from (select jsonb_build_object(
     'id',p.details->>'legacyItemId','name',p.name,'price',p.price::text,
     'cost',p.cost::text,'quantity',v.on_hand::text) as entry
    from zyra.products p join zyra.inventory_balances v on v.product_id=p.id
    where ${projection !== "receipts"}::boolean and v.book_id=b.id and p.book_id=b.id and p.asset='GHS' and p.archived_at is null limit ${comparisonLimit + 1}) limited),'[]') as products
  from zyra.businesses c join zyra.books b on b.business_id=c.id
  where current_setting('neon.branch_id',true)=${target} and current_database()='neondb'
  and c.slug=${slug} and b.environment='test' and not c.personal
  and (${admin}::boolean or (not (c.settings ? 'ownershipReview') and exists (
   select 1 from zyra.identities a where a.provider='thirdweb' and a.subject=${owner}
   and a.merchant_id=c.owner_id and a.verified_at is not null and a.revoked_at is null
   and zyra.can_staff(a.merchant_id,c.id,'reports.read'))))
  `,
    ],
    { readOnly: true },
  );
  const data = rows.length === 1 ? (rows[0] as Snapshot) : null;
  // A partial snapshot must never look like a complete merchant history.
  if (
    !data ||
    data.receipts.length > comparisonLimit ||
    data.products.length > comparisonLimit
  )
    return null;
  return data;
}

function units(value: unknown, precision: number) {
  const [whole, fraction = ""] = String(value).split(".");
  if (!/^\d+(\.\d+)?$/.test(String(value)) || fraction.length > precision)
    throw Error("Precision mismatch");
  return BigInt(whole + fraction.padEnd(precision, "0"));
}

export function receipts<
  T extends Pick<
    CompanyInvoice,
    | "reference"
    | "amount"
    | "paymentMethod"
    | "currency"
    | "paid_at"
    | "companySlug"
  > & { id: string },
>(slug: string, source: T[], pg: Snapshot) {
  const byId = new Map(pg.receipts.map((r) => [r.id, r]));
  const cash = source.filter((r) => r.paymentMethod === "cash");
  if (byId.size !== pg.receipts.length || cash.length !== byId.size)
    throw Error("Receipt count mismatch");
  return source.map((row) => {
    if (row.paymentMethod !== "cash") return row;
    const match = byId.get(row.id);
    if (
      !match ||
      row.companySlug !== slug ||
      row.currency !== "GHS" ||
      row.reference !== match.reference ||
      units(row.amount, 2) !== BigInt(match.units) ||
      Date.parse(row.paid_at) !== Date.parse(match.paid)
    )
      throw Error("Receipt mismatch");
    byId.delete(row.id);
    // Keep original decimal scale, customer fields and display timestamps.
    const digits = match.units.padStart(3, "0");
    const formatted = digits.slice(0, -2) + "." + digits.slice(-2);
    const scale = String(row.amount).split(".")[1]?.length ?? 0;
    return {
      ...row,
      reference: match.reference,
      amount: scale
        ? formatted.slice(0, formatted.indexOf(".") + 1 + scale)
        : digits.slice(0, -2),
    };
  });
}

type Items = NonNullable<NonNullable<Brand["inventory"]>["items"]>;
export function inventory(items: Items, pg: Snapshot) {
  const products = new Map(pg.products.map((p) => [p.id, p]));
  if (products.size !== pg.products.length || items.length !== products.size)
    throw Error("Product count mismatch");
  return items.map((item) => {
    const p = products.get(String(item.id));
    if (
      !p ||
      p.name !== item.name ||
      units(item.quantity, 6) !== units(p.quantity, 6) ||
      units(item.price, 2) !== BigInt(p.price) ||
      (item.costPrice == null ? null : units(item.costPrice, 2)) !==
        (p.cost == null ? null : BigInt(p.cost))
    )
      throw Error("Product mismatch");
    products.delete(p.id);
    return { ...item, name: p.name, quantity: Number(p.quantity) };
  });
}

// Never hide a newer Firestore sale, fail checkout, or log a customer record.
export async function compare<T>(
  slug: string,
  actor: Actor,
  source: T,
  project: (data: Snapshot) => T,
  projection: Projection = "both",
) {
  if (
    !enabled(slug) ||
    (Array.isArray(source) && source.length > comparisonLimit)
  )
    return source;
  try {
    const data = await snapshot(slug, actor, projection);
    if (!data) return source;
    const output = project(data);
    console.info("Rehearsal read matched");
    return output;
  } catch {
    console.warn("Rehearsal unavailable or data changed. Using Firestore.");
    return source;
  }
}
