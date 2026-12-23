import { staffRequest, setAccess } from "./staff.mjs";
import { provisioner } from "./crossmint.mjs";
import { verificationService } from "./didit.mjs";
import { revoke } from "../../src/db/merchant-session.ts";
import { z } from "zod";
import { requestBody } from "../../src/db/merchant-command.ts";
import { dailyReport, dayOf, decimal } from "../../src/lib/merchant/report.ts";
import { shopConfig } from "./runtime.mjs";
import { onboarding, startKyc } from "./onboarding.mjs";
import { accounts } from "./accounts.mjs";
import { AccessError, withMerchant } from "../../src/db/merchant-session.ts";

const input = z.union([
  staffRequest,
  z.strictObject({
    key: z.uuidv4(),
    command: z.strictObject({
      action: z.literal("editProduct"),
      sku: z.string().trim().min(1).max(64),
      name: z.string().trim().min(1).max(160),
      priceMinor: z.string().regex(/^[1-9]\d{0,13}$/),
      category: z.string().trim().max(60).optional(),
      minimum: z.string().regex(/^\d{1,12}$/),
    }),
  }),
  z.strictObject({
    key: z.uuidv4(),
    command: z.strictObject({
      action: z.literal("preferences"),
      category: z.string().trim().min(1).max(60),
      accent: z.enum(["blue", "plum", "green"]),
      note: z.string().trim().max(100),
      method: z.enum([
        "cash",
        "manual_mobile_money",
        "mobile_money",
        "card",
        "stellar",
        "base",
      ]),
    }),
  }),
  z.strictObject({
    key: z.uuidv4(),
    command: z.strictObject({ action: z.literal("endSessions") }),
  }),
  requestBody.omit({ slug: true }),
  z.strictObject({
    command: z.strictObject({
      action: z.literal("startKyc"),
      previous: z.uuid().nullable(),
      profile: z
        .strictObject({
          address: z.string(),
          tin: z.string(),
          kind: z.enum(["individual", "registered"]).optional(),
        })
        .optional(),
    }),
  }),
  z.strictObject({
    command: z.strictObject({ action: z.literal("read"), day: z.iso.date() }),
  }),
]);

export async function createShop(pool, deliver, provider, createWallet) {
  if (shopConfig(pool) && !provider)
    throw Error("Hosted verification required");
  const { login, logout } = provider
    ? { logout: (token) => revoke(pool, token) }
    : await accounts(pool, deliver);
  const verify = provider && verificationService(pool, provider);
  const provision = provisioner(pool, createWallet);
  const { signup, review, activate } = onboarding(pool, deliver, provider);
  async function view(db, ctx, day) {
    const { permissions, role, name, session } = ctx;
    const has = (p) => permissions.includes(p);
    if (
      day &&
      !has("reports.read") &&
      (!has("shifts.close") || day !== dayOf(Date.now()))
    )
      throw new AccessError(403);
    // A single statement keeps the stock, payment and closure views consistent.
    const {
      rows: [data],
    } = await db.query(
      `
 with activity as (
   select actor,count(*) as actions from zyra.audit_events where $10 and business_id=$3 group by actor
 ), authors as (
   select a.invoice_id,a.actor,m.contact_email from zyra.invoice_authors a
   join zyra.merchants m on m.id::text=a.actor
   where $10 and a.business_id=$3
 ), sales as (
   select a.actor,count(*) as total from authors a join zyra.sales p on p.invoice_id::text=a.invoice_id
   where p.book_id=$1 group by a.actor
 )
 select array(select jsonb_build_object('name',name,'slug',slug) from zyra.businesses
 where (owner_id=$9 or exists(select from zyra.staff s where s.merchant_id=$9 and s.business_id=businesses.id and s.disabled_at is null)) and not personal and not(settings ? 'ownershipReview') and settings->>'writeSandbox'='true'
 order by name) businesses,
 array(select jsonb_build_object('email',m.contact_email,'role',s.role,'suspended',s.suspended,
 'activity',coalesce(activity.actions,0),'sales',coalesce(sales.total,0),
 'pending',false,'expires',null)
 from zyra.staff s join zyra.merchants m on m.id=s.merchant_id
 left join activity on activity.actor=s.merchant_id::text
 left join sales on sales.actor=s.merchant_id::text
 where $10 and s.business_id=$3 and (s.disabled_at is null or s.suspended) and m.contact_email is not null
 union all select jsonb_build_object('email',email,'role',role,'pending',true,'expires',expires_at) from zyra.staff_invitations where $10 and business_id=$3 and accepted_at is null and revoked_at is null and expires_at>clock_timestamp()) team,
 (select jsonb_build_object('category',category,'accent',branding->>'checkoutAccent','note',branding->>'receiptNote')
    from zyra.businesses where id=$3 and $10) profile,
 (select branding->>'checkoutAccent' from zyra.businesses where id=$3) receipt_accent,
 (select branding->>'receiptNote' from zyra.businesses where id=$3) receipt_note,
 (select settings->>'invoiceMethod' from zyra.businesses where id=$3) preferred_method,
 array(select jsonb_build_object('chain',chain,'address',address) from zyra.staging_wallets where business_id=$3 and $8 order by chain) wallets,
 (select settings->>'businessKind' from zyra.businesses where id=$3 and $10) kind,
 (select count(*)=2 and zyra.unrestricted($3,'payments') from zyra.staging_wallets where business_id=$3) ready,
 (select tin_suffix from zyra.business_profiles where business_id=$3 and $8) tin_suffix,
 (select jsonb_build_object('state',decision,'id',didit_session) from zyra.kyc_events where merchant_id=$2
 and environment='test' and workflow=(select settings->>'kycWorkflow' from zyra.businesses where id=$3)
 order by observed_at desc,(decision='approved') asc limit 1) kyc,
 array(select jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,
 'category',(select name from zyra.product_categories where id=p.category_id),
 'parentSku',(select root.sku from zyra.product_variants v join zyra.products root on root.id=v.parent_id where v.product_id=p.id),
 'variant',(select attributes->>'label' from zyra.product_variants where product_id=p.id),'minimum',p.minimum_stock,'priceMinor',p.price::text,'price',p.price/100.0,'costPrice',case when $7 then p.cost/100.0 end,'quantity',coalesce(sum(b.on_hand),0))
 from zyra.products p left join zyra.inventory_balances b on b.product_id=p.id
 where $4 and p.book_id=$1 group by p.id order by p.name) products,
 array(select jsonb_build_object('id',i.id,'createdBy',authors.contact_email,'title',i.title,'dueDate',i.due_date,'reference',i.reference,'createdAt',i.created_at,'allowPartial',i.allow_partial,'taxMinor',i.tax::text,'discountMinor',i.discount::text,
 'receipts',p.receipts,'remainingMinor',(i.amount-coalesce(p.paid,0))::text,
 'paidAt',case when p.paid=i.amount then p.confirmed_at end,'transactionId',case when $8 and i.method='crypto' then p.provider_tx end,'asset',i.asset,'fee',coalesce(p.fee,0)::text,'decimals',a.decimals,'units',i.amount::text,'method',i.method,
 'items',array(select jsonb_build_object('id',l.product_id,'name',l.name,'price',l.unit_price/100.0,'quantity',l.quantity,'costPrice',case when $7 then l.unit_cost/100.0 end) from zyra.invoice_items l where l.invoice_id=i.id order by l.position))
 from zyra.invoices i join zyra.assets a on a.book_id=i.book_id and a.code=i.asset cross join lateral (
   select max(confirmed_at) confirmed_at,max(provider_tx) provider_tx,sum(amount) paid,sum(fee) fee,
     jsonb_agg(jsonb_build_object('reference',case when i.allow_partial then provider_reference else i.reference end,
       'time',confirmed_at,'amount',amount::text,'fee',coalesce(fee,0)::text) order by confirmed_at,id) receipts
   from zyra.payments where invoice_id=i.id and state='confirmed'
 ) p
 left join authors on authors.invoice_id=i.id::text
 where $5 and i.book_id=$1 and ($11 or i.id::text in
   (select invoice_id from zyra.invoice_authors where business_id=$3 and actor=$9::uuid::text)) order by i.created_at desc) invoices,
 array(select jsonb_build_object('closedAt',closed_at,'snapshot',snapshot) from zyra.daily_closures where $6 and book_id=$1 order by day desc) closures`,
      [
        ctx.book,
        ctx.owner,
        ctx.business,
        !day && has("stock.read"),
        !!day || has("sales.read"),
        !!day,
        has("stock.manage") && role !== "staff",
        !day && role === "owner",
        ctx.actor,
        !day && has("staff.manage"),
        has("reports.read"),
      ],
    );
    if (day) {
      const entries = data.invoices.flatMap((i) => {
        const rows = [...(i.receipts || [])];
        if (!i.paidAt)
          rows.push({
            reference: i.reference,
            time: i.createdAt,
            amount: i.remainingMinor,
            fee: "0",
            unpaid: true,
          });
        return rows.map((row) => ({
          id: row.reference,
          time: row.time,
          amount: row.amount,
          fee: row.fee,
          decimals: i.decimals,
          currency: i.asset,
          status: row.unpaid ? "unpaid" : "paid",
          method: {
            cash: "Cash",
            manual_mobile_money: "Manual MoMo",
            card: "Card",
            mobile_money: "Mobile money",
            crypto: "USDC",
          }[i.method],
        }));
      });
      const byId = new Map(entries.map((row) => [row.id, row]));
      const closed = data.closures.map(({ closedAt, snapshot: s }) => {
        const rows = s.references.map((id) => byId.get(id));
        const totals = dailyReport(
          s.day,
          rows.map((row) => ({ ...row, time: s.day })),
          [],
        ).totals;
        return { day: s.day, closedAt, rows, totals };
      });
      return {
        canClose: has("shifts.close"),
        name,
        report: dailyReport(day, entries, closed),
        history: has("reports.read") ? closed.map((r) => r.day) : [],
      };
    }
    return {
      session,
      receiptBrand: { accent: data.receipt_accent, note: data.receipt_note },
      preferences: data.profile ?? undefined,
      preferredMethod: data.preferred_method ?? "cash",
      wallets: role === "owner" ? data.wallets : undefined,
      businesses: data.businesses,
      team: data.team,
      slug: ctx.slug,
      role,
      name,
      permissions,
      approved: has("sales.create") && data.kyc?.state === "approved",
      businessKind: data.kind ?? undefined,
      walletSetup:
        role === "owner" && provider && data.kyc?.state === "approved"
          ? data.ready
            ? "ready"
            : createWallet
              ? "pending"
              : "unconfigured"
          : undefined,
      tinSuffix: data.tin_suffix ?? undefined,
      verification:
        role === "owner" ? (data.kyc ?? { state: "new", id: null }) : undefined,
      products: data.products,
      invoices: data.invoices.map(({ units, items, method, ...i }) => {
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
          paymentMethod:
            method === "manual_mobile_money" ? "mobile_money" : method,
          status: i.paidAt ? "Paid" : "Unpaid",
          metadata: {
            original_amount: Number(amount),
            original_currency: i.asset,
            selectedItems: items,
          },
        };
      }),
    };
  }
  function snapshot(token) {
    return withMerchant(pool, token, undefined, view);
  }
  async function run(token, session, body, user) {
    async function sync(action, previous) {
      const result = await verify(token, session, action, previous);
      if (result.state === "approved") {
        try {
          await provision(token, session, user);
        } catch (error) {
          if (error instanceof AccessError && error.status !== 403) throw error;
          // The decision remains valid. Partial setup can be retried via Check status.
          return {
            ...(await withMerchant(pool, token, session, view)),
            walletSetup: "failed",
          };
        }
      }
      return {
        ...(await withMerchant(pool, token, session, view)),
        verificationUrl: result.url,
      };
    }
    if (!session) throw new AccessError(409);
    if (verify && body?.command?.action === "refreshKyc") {
      z.strictObject({
        command: z.strictObject({ action: z.literal("refreshKyc") }),
      }).parse(body);
      return sync("refreshKyc");
    }
    const { command, key } = input.parse(body);
    if (command.action === "startKyc") {
      await withMerchant(pool, token, session, (db, ctx) =>
        activate(db, ctx, command.profile),
      );
      if (verify) return sync("startKyc", command.previous);
    }
    return withMerchant(pool, token, session, async (db, ctx) => {
      if (
        command.action === "close" &&
        !ctx.permissions.includes("reports.read") &&
        command.day !== dayOf(Date.now())
      )
        throw new AccessError(403);
      if (command.action === "editProduct") {
        if (!ctx.permissions.includes("stock.manage"))
          throw new AccessError(403);
        const logged = await db.query(
          "insert into zyra.audit_events(id,business_id,actor,action,subject) values($1,$2,$3,'stock.edit',$4) on conflict(id) do nothing returning id",
          [key, ctx.business, ctx.actor, command.sku],
        );
        if (logged.rowCount) {
          if (command.category)
            await db.query(
              "insert into zyra.product_categories(book_id,name) values($1,$2) on conflict(book_id,name) do nothing",
              [ctx.book, command.category],
            );
          const updated = await db.query(
            `update zyra.products set name=$1,price=$2,minimum_stock=$3,
             category_id=case when $6::text is null then category_id else
               (select id from zyra.product_categories where book_id=$4 and name=$6 and archived_at is null) end
             where book_id=$4 and sku=$5 and asset='GHS' and archived_at is null returning id`,
            [
              command.name,
              command.priceMinor,
              command.minimum,
              ctx.book,
              command.sku,
              command.category,
            ],
          );
          if (updated.rowCount !== 1) throw new AccessError(409);
        }
      } else if (
        command.action === "preferences" ||
        command.action === "endSessions"
      ) {
        if (
          !ctx.permissions.includes("staff.manage") ||
          (command.action === "endSessions" && ctx.actor !== ctx.owner)
        )
          throw new AccessError(403);
        const event = await db.query(
          "insert into zyra.audit_events(id,business_id,actor,action,subject) values($1,$2,$3,$4,$2::uuid::text) on conflict(id) do nothing returning id",
          [key, ctx.business, ctx.actor, "account." + command.action],
        );
        if (event.rowCount && command.action === "preferences") {
          const updated = await db.query(
            `update zyra.businesses set category=$1,
               branding=branding || jsonb_build_object('checkoutAccent',$2::text,'receiptNote',$3::text),
               settings=settings || jsonb_build_object('invoiceMethod',$4::text)
             where id=$5 and (owner_id=$6 or
               (zyra.can_staff($6,id,'staff.manage') and coalesce(settings->>'invoiceMethod','cash')=$4))
             returning id`,
            [
              command.category,
              command.accent,
              command.note,
              command.method,
              ctx.business,
              ctx.actor,
            ],
          );
          if (!updated.rowCount) throw new AccessError(403);
        } else if (event.rowCount) {
          await db.query(
            "update zyra.merchant_sessions set revoked_at=now() where merchant_id=$1 and business_id=$2 and id<>$3 and revoked_at is null",
            [ctx.actor, ctx.business, ctx.session],
          );
        }
      } else if (command.action === "startKyc")
        await startKyc(db, ctx, command.previous);
      else if (command.action === "staff")
        await setAccess(db, ctx, command, key, user);
      else if (command.action !== "read") {
        if (command.action === "record")
          await db.query(
            "select id from zyra.merchants where id=$1 for share",
            [ctx.owner],
          );
        const written = await db.query(
          "select zyra.staff_write($1,$2,$3,$4) as result",
          [ctx.actor, ctx.slug, key, command],
        );
        // An older database function silently ignores unknown JSON fields.
        // Roll back these writes if migration 0019 has not been applied yet.
        if (
          ((command.action === "invoice" &&
            (command.allowPartial ||
              command.discountMinor ||
              command.discountBps ||
              command.taxBps)) ||
            (command.action === "record" && command.amountMinor) ||
            (command.action === "product" &&
              (command.category ||
                command.opening ||
                command.minimum ||
                command.parentSku))) &&
          written.rows[0].result.termsVersion !== 1
        )
          throw new AccessError(403);
        if (command.action === "invoice") {
          const { invoiceId } = written.rows[0].result;
          if (command.dueDate)
            await db.query(
              "update zyra.invoices set due_date=$1 where id=$2 and book_id=$3 and due_date is null",
              [command.dueDate, invoiceId, ctx.book],
            );
          return { ...(await view(db, ctx)), createdInvoiceId: invoiceId };
        }
      }
      return view(db, ctx, command.day);
    });
  }
  return { login, logout, snapshot, run, signup, review };
}
