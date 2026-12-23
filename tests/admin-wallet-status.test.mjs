import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Keypair } from "@stellar/stellar-sdk/base";

test("Superadmin reads published company wallets without exposing or persisting custody data", async t => {
  const network = process.env.NEXT_PUBLIC_STELLAR_NETWORK;
  process.env.NEXT_PUBLIC_STELLAR_NETWORK = "testnet";
  const state = globalThis.adminFixture = {
    admin: false, owner: "0x" + "1".repeat(40), rows: new Map(),
    brand: { slug: "shop", payment: { receiver: "" } },
  };
  const modules = {
    "next/server": "export const NextResponse=Response, NextRequest=Request",
    "@/lib/admin-session": "export const isAdmin=()=>adminFixture.admin, loginRequired=()=>new Response(null,{status:401})",
    "@/lib/brand-storage": "export const getAllBrands=()=>[adminFixture.brand], getBrandBySlug=()=>adminFixture.brand, saveBrand=()=>{throw Error()}",
    "@/lib/company-invoice-storage": "export const getAllCompanyInvoices=()=>[]",
    "@/lib/crypto-invoice-storage": "export const getAllCompanyCryptoInvoices=()=>[]",
    "./company-ownership": "export const companyOwner=()=>adminFixture.owner",
    "./firestore": `export const getFirestoreInstance=()=>({collection: name=>({
      doc: key=>({get: async()=>{
        if(name!=="stellarTestnetMerchantWallets") throw Error();
        const row=adminFixture.rows.get(key);
        return {exists:!!row,data:()=>row};
      }})
    })})`,
  };
  modules["@/lib/firestore"] = modules["./firestore"];
  const hooks = registerHooks({resolve(id, context, next) {
    if (Object.hasOwn(modules,id)) return {shortCircuit:true,url:"data:text/javascript,"+encodeURIComponent(modules[id])};
    if (id.startsWith("@/lib/") || ["./payment-methods","./stellar","./company-claim"].includes(id))
      return {shortCircuit:true,url:new URL("../src/lib/"+id.split("/").pop()+".ts",import.meta.url).href};
    return next(id,context);
  }});
  t.after(() => {
    hooks.deregister();
    delete globalThis.adminFixture;
    if (network === undefined) delete process.env.NEXT_PUBLIC_STELLAR_NETWORK;
    else process.env.NEXT_PUBLIC_STELLAR_NETWORK = network;
  });
  const { GET } = await import("../src/app/api/brands/[slug]/route.ts");
  const list = await import("../src/app/api/admin/companies/route.ts");
  const analytics = await import("../src/app/api/admin/companies/[slug]/analytics/route.ts");
  const { adminCryptoStatus } = await import("../src/lib/admin-payment-status.ts");
  const params = {params:Promise.resolve({slug:"shop"})};
  const request = new Request("https://example.org/api/brands/shop?includeWallet=1");
  const editor = () => GET(request,params);
  assert.equal((await editor()).status,401);
  const publicBrand = await GET(new Request("https://example.org/api/brands/shop"),params);
  assert.deepEqual(await publicBrand.json(),state.brand);
  state.admin = true;
  const key = state.owner+":shop";
  const receiver = Keypair.random().publicKey();
  state.rows.set(state.owner+":",{receiver});
  async function check(automatic,configured) {
    const response = await editor();
    assert.match(response.headers.get("cache-control"),/no-store/);
    assert.deepEqual(await response.json(),{brand:state.brand,automatic});
    assert.equal(adminCryptoStatus(state.brand.payment,automatic).configured,configured);
    assert.equal((await (await list.GET()).json())[0].paymentMethods.crypto,configured);
    assert.equal((await (await analytics.GET(request,params)).json()).paymentMethods.crypto,configured);
  }
  await check("missing",false);
  state.rows.set(key,{publicKey:receiver,ciphertext:"private"});
  await check("pending",false);
  state.rows.get(key).receiver = receiver;
  await check("ready",true);
  assert.match(adminCryptoStatus({}, "ready").label,/automatic/);
  state.brand.payment.receiver = "invalid";
  await check("ready",false);
  state.brand.payment.receiver = receiver;
  assert.match(adminCryptoStatus(state.brand.payment,"ready").label,/manual/);
  process.env.NEXT_PUBLIC_STELLAR_NETWORK = "public";
  await check("unsupported",true);
  state.brand.payment.receiver = "";
  await check("unsupported",false);
  process.env.NEXT_PUBLIC_STELLAR_NETWORK = "testnet";
  state.owner = undefined;
  await check("unverified",false);
});
