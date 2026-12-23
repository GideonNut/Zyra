// Only synthetic test data. Reused inside a deliberately rolled-back Neon transaction.
import { randomUUID } from "node:crypto";
export function fixture(options = {}) {
  const actor = randomUUID(),
    business = randomUUID(),
    book = randomUUID();
  const owner = "0x" + actor.replaceAll("-", "") + "01234567";
  const slug = options.slug ?? "sandbox-" + business;
  const seed = [
    ["insert into zyra.merchants(id) values($1)", [actor]],
    [
      "insert into zyra.identities(provider,subject,merchant_id,verified_at) values('thirdweb',$1,$2,now())",
      [owner, actor],
    ],
    [
      `insert into zyra.businesses(id,slug,name,owner_id,owner_verified_at,settings) values
 ($1,$2,'Synthetic shop',$3,now(),'{"writeSandbox":true,"cash":true,"manual_mobile_money":true,"kycWorkflow":"test-only"}')`,
      [business, slug, actor],
    ],
    [
      "insert into zyra.books(id,business_id,environment) values($1,$2,'test')",
      [book, business],
    ],
    ["insert into zyra.assets values($1,'GHS',2,'fiat','GHS')", [book]],
    [
      "insert into zyra.kyc_sessions(didit_session,merchant_id,environment,workflow) values($1,$2,'test','test-only')",
      [business, actor],
    ],
  ];
  const decision = (status) => [
    `insert into zyra.kyc_events(merchant_id,environment,workflow,didit_session,decision,event_key,observed_at)
 values($1,'test','test-only',$2,$3,$4,clock_timestamp())`,
    [actor, business, status, randomUUID()],
  ];
  return { actor, business, book, owner, slug, seed, decision };
}
export const product = {
  action: "product",
  sku: "A",
  name: "Rice",
  priceMinor: "1250",
  costMinor: "700",
};
export const adjust = {
  action: "adjust",
  sku: "A",
  delta: "1.5",
  reason: "Opening",
};
export const invoice = {
  action: "invoice",
  title: "Rice",
  method: "cash",
  amountMinor: "1875",
  items: [{ sku: "A", quantity: "1.5" }],
};
