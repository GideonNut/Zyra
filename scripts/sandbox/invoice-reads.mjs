import { z } from "zod";
import { AccessError } from "../../src/db/merchant-session.ts";
import { decimal, dailyReport } from "../../src/lib/merchant/report.ts";

function format(rows) {
  return rows.map(({ units, items, method, ...i }) => {
    const amount = decimal(units, i.decimals);
    const crypto = method === "crypto";
    const online = crypto || method === "card" || method === "mobile_money";
    return {
      ...i,
      amount: crypto ? units : amount,
      currency: i.asset,
      ...(online ? { checkoutPath: "/checkout/" + i.reference } : {}),
      ...(crypto
        ? {
            destinationToken: {
              symbol: "USDC",
              decimals: i.decimals,
              name: i.asset,
              chainId: i.asset === "USDC-Base" ? 84532 : 0,
              address: "",
            },
          }
        : {}),
      paymentMethod: method === "manual_mobile_money" ? "mobile_money" : method,
      status: i.paidAt ? "Paid" : "Unpaid",
      metadata: {
        original_amount: Number(amount),
        original_currency: i.asset,
        selectedItems: items,
      },
    };
  });
}

// Only hydrate items, receipts and author details after limiting the page.
const details = `select jsonb_build_object('id',i.id,'createdBy',author.contact_email,'title',i.title,'dueDate',i.due_date,'reference',i.reference,'createdAt',i.created_at,'allowPartial',i.allow_partial,'taxMinor',i.tax::text,'discountMinor',i.discount::text,
 'receipts',p.receipts,'remainingMinor',(i.amount-coalesce(p.paid,0))::text,
 'paidAt',case when p.paid=i.amount then p.confirmed_at end,'transactionId',case when scope.owner and i.method='crypto' then p.provider_tx end,'asset',i.asset,'fee',coalesce(p.fee,0)::text,'decimals',a.decimals,'units',i.amount::text,'method',i.method,
 'items',array(select jsonb_build_object('id',l.product_id,'name',l.name,'priceMinor',l.unit_price::text,'costMinor',case when scope.costs then l.unit_cost::text end,'price',l.unit_price/100.0,'quantity',l.quantity,'costPrice',case when scope.costs then l.unit_cost/100.0 end) from zyra.invoice_items l where l.invoice_id=i.id order by l.position))
 as invoice, i.id, i.sort_key
 from page_rows i cross join scope  join zyra.assets a on a.book_id=i.book_id and a.code=i.asset cross join lateral (
   select max(confirmed_at) confirmed_at,max(provider_tx) provider_tx,sum(amount) paid,sum(fee) fee,
     jsonb_agg(jsonb_build_object('reference',case when i.allow_partial then provider_reference else i.reference end,
       'time',confirmed_at,'amount',amount::text,'fee',coalesce(fee,0)::text) order by confirmed_at,id) receipts
   from zyra.payments where invoice_id=i.id and state='confirmed'
 ) p

 left join zyra.invoice_authors ia on scope.team and ia.business_id=scope.business and ia.invoice_id=i.id::text
 left join zyra.merchants author on author.id::text=ia.actor`;

export { format as formatOverview };

// This predicate also scopes totals, exports, and recovery to the signed-in actor.
const visible = `i.book_id=s.book and (s.reports or i.id::text in
 (select invoice_id from zyra.invoice_authors where business_id=(select business from scope) and actor=(select actor::text from scope)))`;
const pending = `i.method in ('card','mobile_money','crypto') and not exists
 (select from zyra.payments p where p.invoice_id=i.id and p.state='confirmed')`;
const balances = `select p.invoice_id,sum(p.amount) paid,count(*) receipts,
 sum(p.amount) filter(where p.confirmed_at>=date_trunc('day',now(),'Africa/Accra')) today,
 sum(p.amount) filter(where p.confirmed_at>=date_trunc('day',now(),'Africa/Accra')-interval '6 days') week
 from zyra.payments p join scope s on s.book=p.book_id
 where p.state='confirmed' group by p.invoice_id`;

// The inbox also shows current stock warnings and verification updates.
// Only expose the revision, never another actor's audit records.
const revision = `(select jsonb_build_array(current_date,
 (select max(created_at) from zyra.audit_events where business_id=s.business and action in ('sandbox.product','sandbox.adjust','stock.edit')),
 (select max(observed_at) from zyra.kyc_events where merchant_id=b.owner_id and environment='test' and s.owner)
 )::text from scope s join zyra.businesses b on b.id=s.business)`;

export const overview = `payload.* from lateral (
 with scope as (select $1::uuid book,$3::uuid business,$9::uuid actor,$11::boolean reports,
 $7::boolean costs,$8::boolean owner,$10::boolean team),
 eligible as (select i.id,i.asset,i.amount,i.tax,i.method,i.created_at
 from zyra.invoices i cross join scope s where $5 and ${visible}),
 recent as (select id from eligible order by created_at desc,id desc limit 5),
 page_rows as (select i.*,i.created_at sort_key from zyra.invoices i
 join (select id from recent union select id from eligible where id=$6::uuid) r on r.id=i.id),
 hydrated as (${details}),
 paid as (${balances}),
 totals as (select count(*) total,coalesce(sum(p.receipts),0) receipts,
 count(*) filter(where i.method in ('card','mobile_money','crypto') and p.paid is null) pending,
 coalesce(sum(p.today) filter(where i.asset='GHS'),0)::text today,
 coalesce(sum(p.week) filter(where i.asset='GHS'),0)::text week,
 count(*) filter(where i.asset='GHS' and p.paid=i.amount) completed,
 coalesce(sum(p.paid) filter(where i.asset='GHS'),0)::text lifetime
 from eligible i left join paid p on p.invoice_id=i.id),
 margins as (select i.id,i.amount-i.tax-round(sum(l.quantity*l.unit_cost)) margin
 from eligible i join paid p on p.invoice_id=i.id and p.paid=i.amount
 join zyra.invoice_items l on l.invoice_id=i.id
 where $11 and $7 and i.asset='GHS' group by i.id,i.amount,i.tax having bool_and(l.unit_cost is not null))
 select array(select invoice from hydrated where id in (select id from recent) order by sort_key desc,id desc) invoices,
 (select invoice from hydrated where id=$6) focused,
 (select to_jsonb(totals)||jsonb_build_object('revision',${revision},'profit',case when $11 and $7 then
 (select sum(margin)::text from margins) end,
 'costed',case when $11 and $7 then (select count(*) from margins) end) from totals) summary
 ) payload`;

const cursor = z.strictObject({ id: z.uuid(), value: z.string().max(1024) });
const money = z.string().regex(/^(?:\d{1,16}(?:\.\d{0,8})?)?$/);
const filter = z.strictObject({
  search: z.string().max(500),
  customer: z.string().max(500),
  status: z.array(z.enum(["paid", "unpaid", "partial", "pending"])).max(4),
  paymentMethod: z
    .array(z.enum(["mobile_money", "card", "cash", "crypto"]))
    .max(4),
  from: z.iso.datetime().nullable(),
  to: z.iso.datetime().nullable(),
  min: money,
  max: money,
});
export const invoiceRequest = z.strictObject({
  command: z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("watch"), after: z.uuid().nullable() }),
    z.strictObject({
      action: z.literal("ledger"),
      invoiceId: z.uuid().optional(),
      cursor: cursor.nullish(),
      sort: z.enum(["date", "amount", "customer"]).default("date"),
      order: z.enum(["asc", "desc"]).default("desc"),
      filters: filter.optional(),
      purpose: z
        .enum([
          "list",
          "export",
          "analytics",
          "notifications",
          "settlements",
          "profit",
        ])
        .default("list"),
    }),
  ]),
});

export async function invoiceRead(db, ctx, command) {
  const has = (p) => ctx.permissions.includes(p);
  if (!has("sales.read")) throw new AccessError(403);
  const params = [
    ctx.book,
    ctx.business,
    ctx.actor,
    has("reports.read"),
    has("stock.manage") && ctx.role !== "staff",
    ctx.role === "owner",
    has("staff.manage"),
  ];
  const scope = `scope as (select $1::uuid book,$2::uuid business,$3::uuid actor,$4::boolean reports,
 $5::boolean costs,$6::boolean owner,$7::boolean team)`;
  if (command.action === "watch") {
    const {
      rows: [state],
    } = await db.query(
      `with ${scope},
   eligible as (select i.id,i.method,i.reference from zyra.invoices i cross join scope s where ${visible}),
   batch as (select i.id,i.reference from eligible i where ${pending}
   and (exists(select 1 from zyra.payment_jobs j where j.key=i.reference
      and j.queue in ('onlineReceipts','cctpTestnet','cctpPublic') and j.due<=now()
      and (j.queue='onlineReceipts' or coalesce((j.payload->>'nextCheck')::numeric,0)<=extract(epoch from now())*1000))
     -- Registry jobs use keyed identifiers. The worker resolves them only
     -- for started checkouts and verifies the due time before dispatch.
     or ($9 and exists(select 1 from zyra.payments p where p.invoice_id=i.id and p.state='pending')))
   order by (i.id>$8::uuid) desc,i.id limit 10)
   select ${revision} revision,(select count(*) from eligible)::int total,
   (select count(*) from zyra.payments p join eligible i on i.id=p.invoice_id where p.book_id=$1 and p.state='confirmed')::int receipts,
   array(select jsonb_build_object('id',id,'reference',reference) from batch order by (id>$8::uuid) desc,id) batch`,
      [...params, command.after, !!process.env.ZYRA_TESTNET_REGISTRY_SECRET],
    );
    return state;
  }
  const { filters: f, purpose, order, sort, cursor: after } = command;
  if (
    (["analytics", "profit"].includes(purpose) && !has("reports.read")) ||
    (purpose === "settlements" && ctx.role !== "owner")
  )
    throw new AccessError(403);
  const size = purpose === "list" ? 50 : 200;
  const bind = (v) => "$" + params.push(v);
  const amount = "i.amount / power(10::numeric,a.decimals)";
  const [key, cast] = {
    amount: [amount, "numeric"],
    date: ["i.created_at", "timestamptz"],
    customer: ["lower(coalesce(i.title,''))", "text"],
  }[sort];
  const where = [visible];
  if (command.invoiceId) where.push(`i.id=${bind(command.invoiceId)}::uuid`);
  if (f?.search)
    where.push(
      `strpos(lower(concat_ws(' ',i.title,case when i.method='crypto' then 'USDC' end,i.id,i.reference)), lower(${bind(f.search)}))>0`,
    );
  if (f?.customer)
    where.push(`strpos(lower(i.title),lower(${bind(f.customer)}))>0`);
  if (f?.from) where.push(`i.created_at>=${bind(f.from)}::timestamptz`);
  if (f?.to) where.push(`i.created_at<${bind(f.to)}::timestamptz`);
  if (f?.min) where.push(`${amount}>=${bind(f.min)}::numeric`);
  if (f?.max) where.push(`${amount}<=${bind(f.max)}::numeric`);
  if (f?.paymentMethod.length)
    where.push(
      `(case when i.method='manual_mobile_money' then 'mobile_money' else i.method::text end)=any(${bind(f.paymentMethod)}::text[])`,
    );
  const status =
    f?.status.length ||
    ["profit", "notifications", "settlements"].includes(purpose);
  if (f?.status.length)
    where.push(
      `(case when p.paid=i.amount then 'paid' when p.paid>0 then 'partial' else 'unpaid' end)=any(${bind(f.status)}::text[])`,
    );
  if (purpose === "profit") where.push("p.paid=i.amount and i.asset='GHS'");
  if (purpose === "notifications")
    where.push(
      "(p.paid>0 or i.due_date<(now() at time zone 'Africa/Accra')::date)",
    );
  if (purpose === "settlements")
    where.push(
      "p.paid=i.amount and i.method in ('crypto','card','mobile_money')",
    );
  const direction = order === "asc" ? "asc" : "desc";
  const seek = after
    ? `where (sort_key,id) ${direction === "asc" ? ">" : "<"} (${bind(after.value)}::${cast},${bind(after.id)}::uuid)`
    : "";
  const result = await db.query(
    `with ${scope},paid as (${balances}),
 filtered as (select i.id,${key} sort_key from zyra.invoices i join zyra.assets a on a.book_id=i.book_id and a.code=i.asset
 cross join scope s ${status ? "left join paid p on p.invoice_id=i.id" : ""} where ${where.join(" and ")}),
 selected as (select * from filtered ${seek} order by sort_key ${direction},id ${direction} limit ${size + 1}),
 page_rows as (select i.*,v.sort_key from selected v join zyra.invoices i on i.id=v.id),
 hydrated as (${details})
 select (select count(*) from filtered)::int total,
 array(select jsonb_build_object('row',invoice,'value',sort_key::text) from hydrated
 order by sort_key ${direction},id ${direction}) entries`,
    params,
  );
  const { entries, total } = result.rows[0];
  const page = entries.slice(0, size),
    last = page.at(-1);
  return {
    invoices: format(page.map((e) => e.row)),
    total,
    next: entries.length > size ? { id: last.row.id, value: last.value } : null,
  };
}

// Closed days use the frozen membership. An open day also receives late
// payments from the immediately preceding run of closed business days.
export async function dayReport(db, ctx, day) {
  const {
    rows: [data],
  } = await db.query(
    `with recursive days(d) as (
 select $2::date union all select d-1 from days join zyra.daily_closures c on c.book_id=$1 and c.day=d-1
 ), bounds as (select min(d)::timestamp at time zone 'Africa/Accra' first,
 ($2::date+1)::timestamp at time zone 'Africa/Accra' until,
 (select closed_at from zyra.daily_closures where book_id=$1 and day=$2) closed from days),
 entries as (
 select case when i.allow_partial then p.provider_reference else i.reference end id,i.reference invoice_ref,i.title,p.confirmed_at stamp,p.amount,p.fee,
 i.asset,i.method,'paid' state from zyra.payments p join zyra.invoices i on i.id=p.invoice_id
 left join zyra.closed_payments c on c.payment_id=p.id cross join bounds b
 where p.book_id=$1 and p.state='confirmed' and
 (c.day=$2 or (b.closed is null and c.payment_id is null and p.confirmed_at>=b.first and p.confirmed_at<b.until))
 union all
 select i.reference,i.reference,i.title,i.created_at,v.outstanding,0,i.asset,i.method,'unpaid'
 from zyra.invoices i join zyra.invoice_balances v on v.invoice_id=i.id cross join bounds b
 where b.closed is null and i.book_id=$1 and i.created_at>=($2::date::timestamp at time zone 'Africa/Accra')
 and i.created_at<b.until and v.outstanding>0)
 select closed,array(select day::text from zyra.daily_closures where book_id=$1 order by day desc) history,
 array(select jsonb_build_object('id',e.id,'invoiceRef',e.invoice_ref,'title',e.title,'time',e.stamp,'amount',e.amount::text,
 'fee',e.fee::text,'currency',e.asset,'decimals',a.decimals,'method',e.method,'status',e.state)
 from entries e join zyra.assets a on a.book_id=$1 and a.code=e.asset) entries from bounds`,
    [ctx.book, day],
  );
  const methods = {
    cash: "Cash",
    manual_mobile_money: "Manual MoMo",
    card: "Card",
    mobile_money: "Mobile money",
    crypto: "USDC",
  };
  const rows = data.entries.map((e) => ({ ...e, method: methods[e.method] }));
  const report = dailyReport(
    day,
    rows,
    data.history.filter((d) => d !== day).map((d) => ({ day: d, rows: [] })),
  );
  if (data.closed) report.closedAt = data.closed.toISOString();
  return {
    name: ctx.name,
    canClose: ctx.permissions.includes("shifts.close"),
    history: ctx.permissions.includes("reports.read") ? data.history : [],
    report,
  };
}
