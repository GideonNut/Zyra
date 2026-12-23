import assert from "node:assert/strict";
import { branch, transact } from "./branch.mjs";
async function verify() {
  const target = await branch();
  const { sql } = target;
  const [summary] = await sql`select
 (select count(*) from zyra.businesses)::int businesses,
 (select count(*) from zyra.wallets where network='stellar:testnet' and custody_ref is null)::int receivers,
 (select count(*) from zyra.invoice_balances where status='paid' and outstanding=0)::int paid,
 (select count(*) from zyra.invoice_items)::int lines,
 (select count(*) from zyra.inventory_balances where on_hand>=0)::int products,
 (select count(*) from zyra.products where cost is null)::int unknown_cost,
 (select sum(amount) from zyra.payments where state='confirmed' and provider='manual:test' and asset='GHS')::int pesewas,
 (select count(*) from zyra.sales)::int sales,
 (select count(*) from zyra.journals)::int journals,
 (select count(*) from zyra.postings)::int postings,
 (select count(*) from (select journal_id from zyra.postings group by journal_id having sum(delta)<>0) x)::int unbalanced,
 (select count(*) from zyra.merchant_balances where available<>0 or pending<>0 or reserved<>0)::int spendable_books`;
  console.log(summary);
  assert.deepEqual(summary, {
    businesses: 3,
    receivers: 2,
    paid: 26,
    lines: 30,
    products: 24,
    unknown_cost: 9,
    pesewas: 333650,
    sales: 26,
    journals: 26,
    postings: 52,
    unbalanced: 0,
    spendable_books: 0,
  });
  const [p] =
    await sql`select zyra.can_staff(r.owner_id,b.id,'sales.create') as allowed,
 zyra.can_staff(j.owner_id,b.id,'reports.read') as unrelated,
 zyra.can_staff(r.owner_id,b.id,'platform.manage') as platform,
 b.settings->>'ownershipReview' as review
 from zyra.businesses b,zyra.businesses r,zyra.businesses j where b.slug='paintbus' and r.slug='rices' and j.owner_id<>b.owner_id`;
  assert.deepEqual(p, {
    allowed: true,
    unrelated: false,
    platform: false,
    review: "provisional-test-only",
  });
  // Always roll back, including when an expected rejection is missing.
  const rollback = sql`do $$begin raise exception 'test rollback' using errcode='Z3001';end$$`;
  await assert.rejects(
    transact(target, [
      sql`insert into zyra.stock_movements(book_id,asset,product_id,location_id,quantity,reason,event_key)
 select book_id,asset,product_id,location_id,-on_hand-1,'test','test-overdraw' from zyra.inventory_balances limit 1`,
      rollback,
    ]),
    (e) => e.code === "23514" && e.message.includes("Insufficient stock"),
  );
  await assert.rejects(
    transact(target, [
      sql`insert into zyra.daily_closures(book_id,day,closed_at,snapshot,payment_count)
 select book_id,(confirmed_at at time zone 'Africa/Accra')::date,now(),
 jsonb_build_object('gross',jsonb_build_object('GHS',sum(amount)::text),'references',jsonb_agg(provider_reference)),count(*)::int
 from zyra.payments where state='confirmed' group by 1,2`,
      sql`insert into zyra.closed_payments(book_id,asset,day,payment_id) select book_id,asset,(confirmed_at at time zone 'Africa/Accra')::date,id from zyra.payments where state='confirmed'`,
      sql`set constraints all immediate`,
      sql`select 1/((sum(payment_count)=26 and sum((snapshot->'gross'->>'GHS')::int)=333650)::int) from zyra.daily_closures`,
      rollback,
    ]),
    { code: "Z3001" },
  );
  const [result] =
    await sql`select count(*)::int as closures from zyra.daily_closures`;
  assert.equal(result.closures, 0);
  console.log(
    "PASS ownership, permission boundaries, oversell rejection, day close and rollback",
  );
}
verify().catch((e) => {
  console.error(
    "Verification stopped",
    e.code,
    e.stack?.split("\n").filter((l) => l.includes("at verify (")),
  );
  process.exitCode = 1;
});
