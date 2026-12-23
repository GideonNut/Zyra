import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import {
  connection,
  enabled,
  inventory,
  receipts,
} from "../src/db/rehearsal.ts";

const slug = "rices",
  paid = "2026-01-01T10:00:00Z";
const row = {
  id: "one",
  reference: "a",
  companySlug: slug,
  currency: "GHS",
  amount: "10.50",
  paymentMethod: "cash",
  paid_at: paid,
  createdAt: paid,
};
const item = { id: "p", name: "Paint", quantity: 1.25, price: 8.4 };
const pg = {
  receipts: [{ id: "one", reference: "a", units: "1050", paid }],
  products: [
    { id: "p", name: "Paint", price: "840", cost: null, quantity: "1.250000" },
  ],
};

test("local opt-in only and endpoint pin", () => {
  const env = { ZYRA_REHEARSAL_READS: "1", NODE_ENV: "development" };
  assert(enabled(slug, env));
  for (const e of [
    {},
    { ...env, NODE_ENV: "production" },
    { ...env, VERCEL: "1" },
  ])
    assert(!enabled(slug, e));
  for (const name of [
    "christies-groceries",
    "fruity-gold",
    "kaftanroyale",
    "kalm-centre",
    "lu-gold",
    "new",
  ])
    assert(!enabled(name, env));
  assert.throws(() => connection("postgresql://example.org/neondb"));
});
test("exact cash amounts, mixed tenders and stock parity", () => {
  const momo = { ...row, id: "m", paymentMethod: "mobile_money" };
  assert.deepEqual(receipts(slug, [row, momo], pg), [row, momo]);
  for (const amount of ["10", "10.5", "10.50", "10000000000000000.99"]) {
    const units =
      BigInt(amount.split(".")[0]) * 100n +
      BigInt((amount.split(".")[1] ?? "").padEnd(2, "0"));
    const data = {
      ...pg,
      receipts: [{ ...pg.receipts[0], units: String(units) }],
    };
    assert.equal(receipts(slug, [{ ...row, amount }], data)[0].amount, amount);
  }
  for (const change of [
    { companySlug: "other" },
    { amount: "10.51" },
    { reference: "b" },
    { paid_at: "" },
    { currency: "USD" },
  ])
    assert.throws(() => receipts(slug, [{ ...row, ...change }], pg));
  assert.throws(() => receipts(slug, [row, row], pg));
  assert.deepEqual(inventory([item], pg), [item]);
  for (const change of [{ quantity: 1.251 }, { costPrice: 0 }, { price: 8.41 }])
    assert.throws(() => inventory([{ ...item, ...change }], pg));
});

test("API handlers honor session, read-only Neon transaction, fallback and rollback", async (t) => {
  const before = { ...process.env };
  process.env.ZYRA_REHEARSAL_READS = "1";
  process.env.NODE_ENV = "test";
  delete process.env.VERCEL;
  process.env.ZYRA_REHEARSAL_DATABASE_URL =
    "postgresql://test:test@ep-snowy-bonus-boklelqz.c-11.us-east-2.aws.neon.tech/neondb";
  const state = (globalThis.previewFixture = {
    calls: 0,
    owner: null,
    admin: false,
    rows: [row],
    pg,
    item,
  });
  const modules = {
    "next/server": "export const NextRequest=Request,NextResponse=Response",
    "@/lib/merchant/session":
      "export const sessionOwner=()=>previewFixture.owner",
    "@/lib/admin-session":
      "export const isAdmin=()=>previewFixture.admin,loginRequired=()=>new Response(null,{status:401})",
    "@/lib/merchant-wallet-store":
      "export const adminCompanyWallet=()=>({automatic:'missing'})",
    "@/lib/admin-payment-status":
      "export const adminCryptoStatus=()=>({configured:false})",
    "@/lib/payment-methods":
      "export const hasMobileMoneyPaymentConfiguration=()=>false",
    "@/lib/crypto-invoice-storage":
      "export const getAllCompanyCryptoInvoices=()=>[]",
    "@/lib/brand-storage":
      "export const getBrandBySlug=()=>({slug:'rices',inventory:{items:[previewFixture.item]}}),saveBrand=()=>{throw Error()}",
    "./firestore": `export const COLLECTIONS={COMPANY_INVOICES:"companyInvoices"};
 export const getFirestoreInstance=()=>({collection:()=>({where:()=>({get:()=>({docs:previewFixture.rows.map(r=>({id:r.id,data:()=>r}))})})})})`,
    "@neondatabase/serverless": `export function neon(){
 const sql=()=>({});
 sql.transaction=async (_,opts)=>{previewFixture.calls++;previewFixture.readOnly=opts.readOnly;if(previewFixture.down)throw Error();return [[previewFixture.pg]]};
 return sql}`,
  };
  modules["@/lib/firestore"] =
    `export const COLLECTIONS={COMPANY_INVOICES:"companyInvoices",STELLAR_PAYMENT_LINKS:"stellar",THIRDWEB_PAYMENT_LINKS:"evm"};
  export const getFirestoreInstance=()=>({
    collection:name=>({where:()=>name,doc:()=>({collection:()=>({doc:()=>"days"})})}),
    runTransaction:fn=>fn({get:name=>({docs:name==="companyInvoices"?previewFixture.rows.map(r=>({id:r.id,data:()=>r})):[]}),
      create:(_,report)=>{previewFixture.saved=report}})
  })`;
  modules["@/lib/stellar"] = "export const getStellarNetwork=()=>'testnet'";
  modules["@/lib/company-claim"] = "export const validSlug=()=>true";
  modules["thirdweb/utils"] = "export const getAddress=x=>x";
  const hooks = registerHooks({
    resolve(id, ctx, next) {
      if (Object.hasOwn(modules, id))
        return {
          shortCircuit: true,
          url: "data:text/javascript," + encodeURIComponent(modules[id]),
        };
      if (id.startsWith("@/") || id === "../db/rehearsal")
        return {
          shortCircuit: true,
          url: new URL(
            "../src/" +
              (id.startsWith("@/") ? id.slice(2) : "db/rehearsal") +
              ".ts" +
              (id.includes("rehearsal") ? "?fixture" : ""),
            import.meta.url,
          ).href,
        };
      return next(id, ctx);
    },
  });
  t.after(() => {
    hooks.deregister();
    delete globalThis.previewFixture;
    for (const key of [
      "NODE_ENV",
      "VERCEL",
      "ZYRA_REHEARSAL_DATABASE_URL",
      "ZYRA_REHEARSAL_READS",
    ])
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
  });
  const { GET } =
    await import("../src/app/api/companies/[slug]/mobile-money-invoices/route.ts");
  const admin =
    await import("../src/app/api/admin/companies/[slug]/analytics/route.ts");
  const args = [
    new Request("http://localhost/"),
    { params: Promise.resolve({ slug }) },
  ];
  assert.equal((await GET(...args)).status, 403);
  assert.equal((await admin.GET(...args)).status, 401);
  assert.equal(state.calls, 0);
  state.owner = "0x" + "1".repeat(40);
  assert.deepEqual(await (await GET(...args)).json(), { invoices: [row] });
  assert.equal(state.calls, 1);
  assert.equal(state.readOnly, true);
  state.admin = true;
  assert.equal((await (await admin.GET(...args)).json()).totalRevenue, 10.5);
  assert.equal(state.calls, 2);
  const brand = await import("../src/app/api/brands/[slug]/route.ts");
  assert.deepEqual((await (await brand.GET(...args)).json()).inventory.items, [
    item,
  ]);
  state.admin = false;
  const sales = await import("../src/app/api/sales/route.ts");
  const request = (action) =>
    sales.POST(
      new Request("http://localhost/", {
        method: "POST",
        body: JSON.stringify({
          slug,
          day: paid.slice(0, 10),
          owner: state.owner,
          action,
        }),
      }),
    );
  const summary = await (await request("read")).json();
  assert.equal(summary.report.totals[0].gross, "10.5");
  assert.equal(state.calls, 4);
  assert.equal((await request("close")).status, 200);
  assert.equal(state.saved.totals[0].gross, "10.5");
  assert.equal(state.calls, 4);
  state.rows = [{ ...row, amount: "11" }];
  for (const down of [false, true]) {
    state.down = down;
    assert.deepEqual(await (await GET(...args)).json(), {
      invoices: state.rows,
    });
  }
  assert.equal(state.calls, 6);
  state.down = false;
  state.rows = Array.from({ length: 501 }, (_, i) => ({
    ...row,
    id: String(i),
  }));
  assert.equal((await (await GET(...args)).json()).invoices.length, 501);
  assert.equal(state.calls, 6);
  process.env.ZYRA_REHEARSAL_READS = "0";
  assert.equal((await GET(...args)).status, 200);
  assert.equal(state.calls, 6);
});
