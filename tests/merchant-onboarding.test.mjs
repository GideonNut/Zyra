import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { generateAccount } from "thirdweb/wallets";
import { createThirdwebClient } from "thirdweb";
import { dailyReport, csv, dayOf } from "../src/lib/merchant/report.ts";

const day = "2026-12-14";
const base = { method:"Stellar", currency:"USDC", time:day+"T22:00:00Z", status:"paid", fee:"0", decimals:7, amount:"10100000" };
test("reconcile in integer units, exclude pending, separate currencies and carry receipts forward once", () => {
  const entries = [{...base,id:"a"}, {...base,id:"b",amount:"1000001",decimals:6},
    {...base,id:"c",currency:"GHS",amount:"9020",decimals:2,fee:"12"},
    {...base,id:"=test",status:"pending"}, {...base,id:"failed",status:"failed"}];
  const report = dailyReport(day, entries, []);
  assert.deepEqual(report.totals, [
    { currency:"USDC", count:2, gross:"2.010001",fees:"0",net:"2.010001" },
    { currency:"GHS", count:1, gross:"90.2",fees:"0.12",net:"90.08" },
  ]);
  assert.ok(csv(report).includes("'=test"));
  const settled = entries.map(r => r.status === "pending" ? {...r, status:"paid", fee:null} : r);
  assert.equal(dailyReport(day, settled, [report]), report);
  const tomorrow = dayOf(day+"T23:00:00-01:00");
  const next = dailyReport(tomorrow, settled, [report]);
  assert.deepEqual(next.rows.map(r=>r.id), ["=test"]);
  assert.equal(next.totals[0].net, null);
  assert.deepEqual(dailyReport("2026-12-16",settled,[report,next]).rows,[]);
});

test("signed signup, session replay protection, hosted decision checks and owner-only daily close", async t => {
  const rows = new Map(), jar = new Map();
  let pending = Promise.resolve();
  function collection(name) {
    const query = (field, val) => ({
      limit() { return this; },
      get() {
        const docs = [...rows].filter(([key,data]) => key.startsWith(name+"/") &&
          !key.slice(name.length+1).includes("/") && (!field || data[field]===val))
          .map(([key])=>snapshot(key));
        return {docs,empty:!docs.length,size:docs.length};
      },
    });
    return {...query(), where:(field,op,val)=>query(field,val), doc(id) {
      const key = name+"/"+id;
      return { key, firestore: db, collection: sub=>collection(key+"/"+sub), get:()=>snapshot(key),
        create(row) { if (rows.has(key)) throw Error("duplicate"); rows.set(key,row); },
        update(data) { rows.set(key,{...rows.get(key),...data}); } };
    }};
  }
  function snapshot(key) {
    const row=rows.get(key);
    return { createTime:{seconds:1,nanoseconds:0}, id:key.split("/").pop(), data:()=>row, exists:!!row, get:k=>row?.[k] };
  }
  const db = {collection,runTransaction(fn) {
    const operation=pending.then(()=>fn({get:ref=>ref.get(),create:(ref,data)=>ref.create(data),set:(ref,data)=>ref.update(data)}));
    pending=operation.catch(()=>{});
    return operation;
  }};
  globalThis.zyraDb=db;
  globalThis.zyraJar={set:(key,value)=>jar.set(key,{value}),get:key=>jar.get(key),delete:key=>jar.delete(key)};
  const mock = code=>({shortCircuit:true,url:"data:text/javascript,"+encodeURIComponent(code)});
  const hooks=registerHooks({resolve(id,ctx,next){
    if (id==="next/headers") return mock("export const cookies=()=>globalThis.zyraJar");
    if (id.endsWith("/firestore") && !id.startsWith("firebase")) return mock(`
      export const getFirestoreInstance=()=>globalThis.zyraDb;
      export const COLLECTIONS={COMPANY_INVOICES:"companyInvoices",STELLAR_PAYMENT_LINKS:"stellarPaymentLinks",THIRDWEB_PAYMENT_LINKS:"thirdwebPaymentLinks"};
    `);
    if (id.startsWith("@/lib/")) return {shortCircuit:true,url:new URL("../src/"+id.slice(2)+".ts",import.meta.url).href};
    if (ctx.parentURL?.includes("/src/lib/") && id.startsWith(".") && !id.endsWith(".ts"))
      return {shortCircuit:true,url:new URL(id+".ts",ctx.parentURL).href};
    return next(id,ctx);
  }});
  t.after(()=>{hooks.deregister();delete globalThis.zyraDb;delete globalThis.zyraJar;});
  process.env.NEXT_PUBLIC_STELLAR_NETWORK="testnet";
  delete process.env.DIDIT_API_KEY;
  const {POST}=await import("../src/app/api/merchant/route.ts");
  const {POST:sales}=await import("../src/app/api/sales/route.ts");
  const {paymentOwner,checkoutAllowed}=await import("../src/lib/merchant/gate.ts");
  const wallet=await generateAccount({client:createThirdwebClient({clientId:"mock"})});
  const owner=wallet.address.toLowerCase();
  const req=(body,origin="https://zyra.test")=>new Request("https://zyra.test/api/merchant",{
    method:"POST",headers:{origin,"Content-Type":"application/json"},body:JSON.stringify({owner,...body})});
  const call=(action,extra={})=>POST(req({action,...extra}));
  const company={slug:"new-shop",name:"Shop",category:"Retail",phone:"+233201234567",email:"owner@example.org"};
  assert.equal((await call("register",company)).status,401);
  assert.equal((await POST(req({action:"challenge"},"https://other.test"))).status,403);
  const local=req({action:"challenge"},"https://127.0.0.1:3227");
  local.headers.set("Host","127.0.0.1:3227");
  assert.equal((await POST(local)).status,200);
  const {message}=await (await call("challenge")).json();
  const proof={signature:await wallet.signMessage({message})};
  assert.equal((await call("login",proof)).status,200);
  const session=[...rows.values()][0];
  const expiry=session.expiresAt.getTime();
  session.expiresAt={toMillis:()=>expiry};
  assert.equal((await call("login",proof)).status,401);
  rows.set("brands/older",{slug:"occupied"});
  assert.equal((await call("register",{...company,slug:"occupied"})).status,409);
  assert.equal((await call("register",{...company,slug:"../bad"})).status,400);
  assert.equal((await call("register",company)).status,200);
  assert.equal(rows.get("brands/new-shop").email,undefined);
  assert.equal(rows.get("companyOwnership/new-shop").owner,owner);
  assert.equal((await call("register",{...company,slug:"second"})).status,409);
  const status=async()=> (await call("status",{slug:company.slug,state:"approved"})).json();
  assert.equal((await status()).state,"unavailable");
  assert.equal(await paymentOwner(req({}),company.slug,"stellar",owner),undefined);
  process.env.DIDIT_API_KEY="mock";
  process.env.DIDIT_WORKFLOW_ID=crypto.randomUUID();
  process.env.DIDIT_ENVIRONMENT="sandbox";
  const decision={session_kind:"user",environment:"sandbox",session_id:crypto.randomUUID(),
    status:"In Review",url:"https://verify.didit.me/session/test",id_verifications:[{status:"Approved"}]};
  t.mock.method(globalThis,"fetch",async(url,opts)=>{
    assert.ok(url.startsWith("https://verification.didit.me/v3/session/"));
    if (opts.body) {
      Object.assign(decision,JSON.parse(opts.body));
      const {session_id, workflow_id, vendor_data} = decision;
      return Response.json({session_id, workflow_id, vendor_data, url:decision.url}, {status:201});
    }
    return Response.json(decision);
  });
  assert.equal((await (await call("start")).json()).url,decision.url);
  assert.equal((await status()).state,"pending");
  const link={companySlug:company.slug,merchantOwner:owner,status:"unpaid",receiver:"G..."};
  assert.equal(await checkoutAllowed(link,"stellar"),false);
  decision.status="Approved";
  assert.equal(await paymentOwner(req({}),company.slug,"stellar",owner),owner);
  assert.equal(await checkoutAllowed(link,"stellar"),true);
  assert.equal(await paymentOwner(req({}),company.slug,"thirdweb",owner),undefined);
  process.env.PAYSTACK_SECRET_KEY="sk_live_mock";
  assert.equal(await paymentOwner(req({}),company.slug,"paystack",owner),undefined);
  process.env.PAYSTACK_SECRET_KEY="sk_test_mock";
  assert.equal(await paymentOwner(req({}),company.slug,"paystack",owner),owner);
  process.env.NEXT_PUBLIC_STELLAR_NETWORK="public";
  assert.equal(await paymentOwner(req({}),company.slug,"stellar",owner),undefined);
  process.env.NEXT_PUBLIC_STELLAR_NETWORK="testnet";
  decision.status="Declined";
  assert.equal(await checkoutAllowed(link,"stellar"),false);
  assert.equal(await checkoutAllowed({...link,status:"paid"},"stellar"),true);
  decision.status="Approved";
  decision.id_verifications=[];
  assert.equal(await checkoutAllowed(link,"stellar"),false);
  Object.assign(decision,{id_verifications:null, features:["ID_VERIFICATION"], sandbox_scenario:null,status_override:{}});
  assert.equal(await checkoutAllowed(link,"stellar"),true);
  decision.id_verifications=[{status:"Declined"}];
  assert.equal(await checkoutAllowed(link,"stellar"),false);
  decision.id_verifications=[{status:"Approved"}];
  assert.equal(await paymentOwner(req({}),"occupied","stellar",owner),undefined);
  decision.environment="live";
  assert.equal((await status()).state,"unavailable");
  decision.environment="sandbox";
  decision.vendor_data="wrong";
  assert.equal((await status()).state,"unavailable");
  const today=dayOf(Date.now());
  const close=(slug)=>sales(req({action:"close",slug,day:today}));
  assert.equal((await close("occupied")).status,403);
  rows.set("companyInvoices/sale",{companySlug:company.slug, paymentMethod:"cash",amount:"15.25",currency:"GHS",paid_at:new Date().toISOString(),reference:"cash_1"});
  rows.set("companyInvoices/other",{companySlug:"occupied",paymentMethod:"cash",amount:"400",currency:"GHS",paid_at:new Date().toISOString(),reference:"cash_2"});
  rows.set("stellarPaymentLinks/stl_1",{companySlug:company.slug,id:"stl_1",status:"unpaid",amount:"10000000",destinationToken:{symbol:"USDC",decimals:7},createdAt:new Date().toISOString()});
  rows.set("cctpTestnet/stl_1",{pending:true,created:Date.now(),state:"minting"});
  const [first,second]=await Promise.all([close(company.slug),close(company.slug)]);
  const result=await first.json();
  assert.equal(result.report.totals[0].gross,"15.25");
  assert.equal(result.report.rows.length,2);
  assert.equal(result.report.rows.find(r=>r.id==="stl_1").status,"pending");
  assert.equal(rows.get("cctpTestnet/stl_1").state,"minting");
  assert.deepEqual(await second.json(),result);
  assert.equal([...rows.keys()].filter(k=>k.includes("/days/")).length,1);
  await call("logout");
  assert.equal((await close(company.slug)).status,403);
});
