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
        set(data) { rows.set(key,data); },
        update(data) { rows.set(key,{...rows.get(key),...data}); } };
    }};
  }
  function snapshot(key) {
    const row=rows.get(key);
    return { createTime:{seconds:1,nanoseconds:0}, id:key.split("/").pop(), data:()=>row, exists:!!row, get:k=>row?.[k] };
  }
  const db = {collection,batch:()=>({create:(ref,data)=>ref.create(data),commit:async()=>{}}),runTransaction(fn) {
    const operation=pending.then(()=>fn({delete:ref=>rows.delete(ref.key),get:ref=>ref.get(),update:(ref,data)=>ref.update(data),create:(ref,data)=>ref.create(data),set:(ref,data)=>ref.update(data)}));
    pending=operation.catch(()=>{});
    return operation;
  }};
  globalThis.zyraDb=db;
  globalThis.zyraJar={set:(key,value)=>jar.set(key,{value}),get:key=>jar.get(key),delete:key=>jar.delete(key)};
  const mock = code=>({shortCircuit:true,url:"data:text/javascript,"+encodeURIComponent(code)});
  const hooks=registerHooks({resolve(id,ctx,next){
    if (id==="next/server") return mock("export const NextRequest=Request, NextResponse=Response;");
    if (id==="@/lib/invoice-registry/paystack") return mock("export const issuePaystack=async()=>{};");
    if (id==="next/headers") return mock("export const cookies=()=>globalThis.zyraJar");
    if (id.endsWith("/firestore") && !id.startsWith("firebase")) return mock(`
      export const getFirestoreInstance=()=>globalThis.zyraDb;
      export const COLLECTIONS={BRANDS:"brands",CRYPTO_INVOICES:"cryptoInvoices",PAYMENT_LINK_BREAKDOWN:"links",COMPANY_INVOICES:"companyInvoices",STELLAR_PAYMENT_LINKS:"stellarPaymentLinks",THIRDWEB_PAYMENT_LINKS:"thirdwebPaymentLinks"};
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
  const {POST:stellar}=await import("../src/app/api/create-payment-link/route.ts");
  const {POST:evm}=await import("../src/app/api/create-thirdweb-payment-link/route.ts");
  const {POST:fiat}=await import("../src/app/api/paystack/initialize/route.ts");
  const {savedCheckout}=await import("../src/lib/merchant/paystack.ts");
  const {GET:open}=await import("../src/app/api/payment-link/[id]/route.ts");
  const checkout=id=>open(req({}),{params:Promise.resolve({id})});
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
  // Preview ingress terminates HTTPS before forwarding to Next over HTTP.
  process.env.NEXT_PUBLIC_APP_URL = "https://zyra.test/";
  const proxy = (body, origin = "https://zyra.test", site = "same-origin") => {
    const headers = new Headers({"Content-Type":"application/json; charset=UTF-8",
      "Sec-Fetch-Site":site, "X-Forwarded-Host":"evil.test"});
    if (origin) headers.set("Origin",origin);
    return POST(new Request("http://localhost:3000/api/merchant", {
      method:"POST",headers,body:JSON.stringify({owner,...body}),
    }));
  };
  for (const origin of ["https://evil.test","https://zyra.test.evil.test","http://zyra.test","null",""]) {
    assert.equal((await proxy({action:"challenge"},origin)).status,403);
  }
  assert.equal((await proxy({action:"challenge"},"https://zyra.test","cross-site")).status,403);
  const {message}=await (await proxy({action:"challenge"})).json();
  assert.ok(message.startsWith("https://zyra.test\n"));
  const proof={signature:await wallet.signMessage({message})};
  assert.equal((await proxy({action:"login",...proof})).status,200);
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
  assert.equal((await (await call("session",{slug:company.slug})).json()).state,undefined);
  const invoice={title:"Invoice",merchantOwner:owner,intent:{amount:"10000000"}};
  assert.equal((await stellar(req({...invoice,companySlug:"occupied"}))).status,403);
  const {id:stellarId}=await (await stellar(req(invoice))).json();
  assert.match(stellarId,/^stl_/);
  const locked=await checkout(stellarId);
  assert.equal(locked.status,403);
  assert.equal(rows.get("stellarPaymentLinks/"+stellarId).checkoutPending,true);
  assert.deepEqual(await locked.json(),{paused:true,amount:"10000000",currency:"USDC",decimals:7});
  const {id:evmId}=await (await evm(req({...invoice,seller:wallet.address,amount:"1",chainId:42220,currencySymbol:"USDC"}))).json();
  assert.match(evmId,/^tw_/);
  const {THIRDWEB_PAYMENT_NETWORKS}=await import("../src/lib/thirdweb-payment-options.ts");
  assert.deepEqual(THIRDWEB_PAYMENT_NETWORKS.map(n=>n.chain.id).sort((a,b)=>a-b),[1,10,137,8453,42161,42220,43114]);
  for(const {chain} of THIRDWEB_PAYMENT_NETWORKS) {
    const result=await evm(req({...invoice,seller:wallet.address,amount:"1",chainId:chain.id,currencySymbol:"USDC"}));
    assert.equal(result.status,200);
  }
  assert.equal((await checkout(evmId)).status,403);
  process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY="pk_test_mock";
  process.env.PAYSTACK_SECRET_KEY="sk_test_mock";
  const card={merchantOwner:owner,customerName:"Test",paymentMethod:"card",currency:"GHS",amount:"2.34",email:"test@example.org"};
  const manual = {...card,companySlug:company.slug,paymentMethod:"mobile_money",skipPayment:true};
  assert.equal((await fiat(req(manual))).status,403);
  const settings = rows.get("brands/new-shop").payment;
  Object.assign(settings,{cashEnabled:true,skipPayments:true});
  for(const paymentMethod of ["cash","mobile_money"]) {
    const recorded=await (await fiat(req({...manual,paymentMethod}))).json();
    assert.equal(recorded.manual,true);
    assert.equal(rows.get("companyInvoices/"+recorded.invoiceId).paymentMethod,paymentMethod);
    rows.delete("companyInvoices/"+recorded.invoiceId);
  }
  const {link:cardLink}=await (await fiat(req(card))).json();
  const reference=cardLink.split("/").pop();
  const {link:momoLink}=await (await fiat(req({...card,paymentMethod:"mobile_money",phoneNumber:"+233201234567"}))).json();
  const momo=momoLink.split("/").pop();
  assert.deepEqual(rows.get("paystackAttempts/"+momo).payload.channels,["mobile_money"]);
  assert.equal((await savedCheckout(momo,true)).available,false);
  assert.equal((await savedCheckout(reference,true)).available,false);
  process.env.NEXT_PUBLIC_APP_URL="https://zyra.test";
  process.env.DIDIT_API_KEY="mock";
  process.env.DIDIT_WORKFLOW_ID=crypto.randomUUID();
  process.env.DIDIT_ENVIRONMENT="sandbox";
  const decision={session_kind:"user",environment:"sandbox",session_id:crypto.randomUUID(),
    status:"In Review",url:"https://verify.didit.me/session/test",id_verifications:[{status:"Approved"}]};
  let charges=0;
  t.mock.method(globalThis,"fetch",async(url,opts)=>{
    if(url==="https://api.paystack.co/transaction/initialize"){
      charges++;
      assert.equal(JSON.parse(opts.body).amount,234);
      return Response.json({status:true,data:{reference,authorization_url:"https://checkout.paystack.com/mock"}});
    }
    if(url.startsWith("https://horizon-testnet.stellar.org/accounts/")){
      const {getUsdcIssuer}=await import("../src/lib/stellar.ts");
      return Response.json({balances:[{asset_code:"USDC",asset_issuer:getUsdcIssuer("testnet"),is_authorized:true}]});
    }
    assert.ok(url.startsWith("https://verification.didit.me/v3/session/"));
    if (opts.body) {
      const input=JSON.parse(opts.body);
      assert.equal(input.callback,"https://zyra.test/kyc");
      assert.equal(input.callback_method,"both");
      Object.assign(decision,input);
      const {session_id, workflow_id, vendor_data} = decision;
      return Response.json({session_id, workflow_id, vendor_data, url:decision.url}, {status:201});
    }
    return Response.json(decision);
  });
  assert.equal((await (await call("start")).json()).url,decision.url);
  assert.equal((await status()).state,"pending");
  const {GET:diditReturn}=await import("../src/app/api/merchant/kyc-return/route.ts");
  const callback = (id=decision.session_id) => diditReturn(new Request(
    "https://zyra.test/kyc?status=Approved&verificationSessionId="+id));
  assert.equal((await callback()).headers.get("location"),"/kyc");
  const link={companySlug:company.slug,merchantOwner:owner,status:"unpaid",receiver:"G..."};
  assert.equal(await checkoutAllowed(link,"stellar"),false);
  decision.status="Approved";
  assert.equal((await callback(crypto.randomUUID())).headers.get("location"),"/kyc");
  const returned = await callback();
  assert.equal(returned.status,303);
  assert.equal(returned.headers.get("location"),"/c/new-shop");
  assert.match(returned.headers.get("cache-control"),/no-store/);
  const profileRow = rows.get("merchantProfiles/"+owner);
  delete profileRow.slug;
  assert.equal((await callback()).headers.get("location"),"/");
  profileRow.slug=company.slug;
  const cookieValue = jar.get("zyra-merchant");
  jar.delete("zyra-merchant");
  assert.equal((await callback()).headers.get("location"),"/kyc");
  jar.set("zyra-merchant",cookieValue);
  assert.equal((await (await call("identity")).json()).state,"approved");
  assert.equal((await checkout(stellarId)).status,403);
  const {Keypair}=await import("@stellar/stellar-sdk/base");
  const receiver=Keypair.random().publicKey();
  rows.set("stellarTestnetMerchantWallets/"+owner+":",{receiver});
  assert.equal((await (await checkout(stellarId)).json()).data.receiver,receiver);
  assert.equal(rows.get("stellarPaymentLinks/"+stellarId).checkoutPending,false);
  rows.set("stellarTestnetMerchantWallets/"+owner+":",{receiver:Keypair.random().publicKey()});
  assert.equal((await (await checkout(stellarId)).json()).data.receiver,receiver);
  assert.equal((await checkout(evmId)).status,403);
  assert.equal((await savedCheckout(reference)).available,true);
  assert.equal((await savedCheckout(momo)).available,true);
  assert.equal(charges,0);
  for(let i=0;i<2;i++) assert.equal((await savedCheckout(reference,true)).url,"https://checkout.paystack.com/mock");
  assert.equal(charges,1);
  assert.equal(await paymentOwner(req({}),company.slug,"stellar",owner),owner);
  assert.equal(await checkoutAllowed(link,"stellar"),true);
  assert.equal(await paymentOwner(req({}),company.slug,"thirdweb",owner),undefined);
  process.env.PAYSTACK_SECRET_KEY="sk_live_mock";
  assert.equal((await savedCheckout(reference,true)).available,false);
  assert.equal(await paymentOwner(req({}),company.slug,"paystack",owner),undefined);
  process.env.PAYSTACK_SECRET_KEY="sk_test_mock";
  assert.equal(await paymentOwner(req({}),company.slug,"paystack",owner),owner);
  process.env.NEXT_PUBLIC_STELLAR_NETWORK="public";
  assert.equal(await paymentOwner(req({}),company.slug,"stellar",owner),undefined);
  process.env.NEXT_PUBLIC_STELLAR_NETWORK="testnet";
  decision.status="Declined";
  assert.equal((await savedCheckout(reference,true)).available,false);
  assert.equal((await checkout(stellarId)).status,403);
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
  const sandboxVendor=decision.vendor_data;
  process.env.DIDIT_ENVIRONMENT="live";
  decision.environment="live";
  const profile=rows.get("merchantProfiles/"+owner);
  profile["didit_live_"+process.env.DIDIT_WORKFLOW_ID]=decision.session_id;
  const {createHash}=await import("node:crypto");
  decision.vendor_data=createHash("sha256").update("zyra-kyc:live:"+owner).digest("hex");
  assert.equal((await checkout(evmId)).status,200);
  process.env.DIDIT_ENVIRONMENT="sandbox";
  decision.environment="sandbox";
  assert.notEqual(decision.vendor_data,sandboxVendor);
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
  // Only a fresh proof from both signers can link a new login.
  const emailWallet = await generateAccount({client:createThirdwebClient({clientId:"mock"})});
  const alias = emailWallet.address.toLowerCase();
  const grant = await (await call("prepareLink",{alias})).json();
  const original = await wallet.signMessage(grant);
  const secondary = await emailWallet.signMessage(grant);
  const bindLogin = signatures => call("linkLogin",{alias,signatures});
  assert.equal((await bindLogin([original,original])).status,409);
  rows.set("merchantProfiles/"+alias,{slug:"other"});
  assert.equal((await bindLogin([original,secondary])).status,409);
  rows.delete("merchantProfiles/"+alias);
  assert.equal((await bindLogin([original,secondary])).status,200);
  assert.equal((await bindLogin([original,secondary])).status,409);
  const primaryCookie = jar.get("zyra-merchant");
  const challenge = await (await call("challenge",{owner:alias})).json();
  assert.equal((await call("login",{owner:alias,signature:await emailWallet.signMessage(challenge)})).status,200);
  const aliasCookie = jar.get("zyra-merchant");
  const linkedSession = rows.get("merchantSessions/"+aliasCookie.value.split(".")[0]);
  linkedSession.expiresAt = {toMillis:()=>expiry};
  const linked = await (await call("session",{owner:alias,slug:company.slug})).json();
  assert.equal(linked.merchantOwner,owner);
  assert.equal(linked.authorized,true);
  const linkedInvoice = {...invoice,seller:wallet.address,amount:"1",chainId:8453,currencySymbol:"USDC"};
  const linkedId = (await (await evm(req(linkedInvoice))).json()).id;
  assert.equal(rows.get("thirdwebPaymentLinks/"+linkedId).receiver,wallet.address);
  assert.equal((await evm(req({...linkedInvoice,seller:alias}))).status,403);
  assert.equal((await evm(req({...linkedInvoice,merchantOwner:alias,seller:alias}))).status,403);
  assert.equal((await stellar(req(invoice))).status,200);
  assert.equal((await call("status",{owner:alias,slug:company.slug})).status,200);
  assert.equal((await close(company.slug)).status,200);
  assert.equal((await close("occupied")).status,403);
  assert.equal((await call("unlinkLogin",{owner:alias})).status,403);
  assert.equal((await call("unlinkLogin")).status,401);
  jar.set("zyra-merchant",primaryCookie);
  assert.equal((await call("unlinkLogin")).status,200);
  jar.set("zyra-merchant",aliasCookie);
  assert.equal((await close(company.slug)).status,403);
  jar.set("zyra-merchant",primaryCookie);
  await call("logout");
  assert.equal((await stellar(req(invoice))).status,403);
  assert.equal((await fiat(req(card))).status,403);
  assert.equal((await close(company.slug)).status,403);
});
