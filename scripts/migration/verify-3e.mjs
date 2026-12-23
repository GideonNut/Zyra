import { readMigrationFiles } from "drizzle-orm/migrator";
// No commit path. The final statement always aborts the HTTP transaction.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { branch, transact } from "./branch.mjs";
import { fixture, product, adjust, invoice } from "./fixture-3e.mjs";
import { command } from "../../src/db/merchant-command.ts";
async function verify() {
  const target = await branch();
  const { sql } = target;
  const shop = fixture();
  const key = randomUUID(),
    payment = randomUUID();
  const write = (data, id = randomUUID()) => sql`select zyra.merchant_write(
 ${shop.owner},${shop.slug},${id}::uuid,${JSON.stringify(command.parse(data))}::jsonb)`;
  const record =
    () => sql`select zyra.merchant_write(${shop.owner},${shop.slug},${payment}::uuid,
 jsonb_build_object('action','record','invoiceId',id::text))
 from zyra.invoices where book_id=${shop.book}::uuid and reference=${key}`;
  // Rehearse pending migrations in the same rollback-only transaction.
  const files = readMigrationFiles({ migrationsFolder: "drizzle" });
  const applied =
    await sql`select hash from drizzle.__drizzle_migrations order by id`;
  assert(applied.length >= 9 && applied.length <= files.length);
  assert.deepEqual(
    applied.map((r) => r.hash),
    files.slice(0, applied.length).map((f) => f.hash),
  );
  const commands = [
    ...files
      .slice(applied.length)
      .flatMap((f) => f.sql.filter((s) => s.trim()).map((s) => sql.query(s))),
    ...shop.seed.map(([s, p]) => sql.query(s, p)),
    write(product),
    write(adjust),
    write(invoice, key),
    write(invoice, key),
    sql.query(...shop.decision("approved")),
    record(),
    record(),
    sql`select zyra.merchant_write(${shop.owner},${shop.slug},${randomUUID()}::uuid,
 jsonb_build_object('action','close','day',(clock_timestamp() at time zone 'Africa/Accra')::date))`,
    sql`set constraints all immediate`,
    sql`select 1/((count(*)=1 and sum(amount)=1875)::int) from zyra.payments where book_id=${shop.book}::uuid`,
    sql`select 1/((count(*)=1 and sum(on_hand)=0)::int) from zyra.inventory_balances where book_id=${shop.book}::uuid`,
    sql`select 1/((count(*)=2 and sum(delta)=0 and max(delta)=1875)::int) from zyra.postings where book_id=${shop.book}::uuid`,
    sql`select 1/((count(*)=1 and max(snapshot->'gross'->>'GHS')='1875' and sum(payment_count)=1)::int)
 from zyra.daily_closures where book_id=${shop.book}::uuid`,
    sql`select 1/((count(*)=5)::int) from zyra.audit_events where business_id=${shop.business}::uuid`,
    sql`do $$begin raise exception 'Phase 3E rollback' using errcode='Z3002';end$$`,
  ];
  await assert.rejects(transact(target, commands), { code: "Z3002" });
  const [result] =
    await sql`select exists(select from zyra.merchants where id=${shop.actor}::uuid)
 or exists(select from zyra.books where id=${shop.book}::uuid) as residue`;
  assert.equal(result.residue, false);
  console.log(
    "PASS Neon synthetic inventory, invoice, receipt, replay, ledger, closure, audit count and rollback",
  );
}
verify().catch((e) => {
  console.error(
    "Write rehearsal stopped",
    e.code,
    e.actual?.code,
    e.actual?.position,
    e.actual?.routine,
  );
  process.exitCode = 1;
});
