// Operator-confirmed assignment to the existing owner of Rices. Never fabricated in Firestore.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { source, target } from "./production.mjs";
import { localPostgres } from "./local.mjs";
import { adaptLegacy, instance } from "./legacy.mjs";
import { importSnapshot } from "./import.mjs";
import { transact } from "./branch.mjs";
const pin = (x) =>
  createHash("sha256")
    .update(x.id + "|" + x.created)
    .digest("hex");
async function run() {
  const dst = await target();
  assert(dst.existing);
  const { sql } = dst;
  const data = await source();
  const profile = data.profiles.find((x) => x.slug === "rices");
  const paint = data.holds.find((x) => x.path.startsWith("brands/")).row;
  assert(
    pin(paint) ===
      "7a906ec464ba8d7110777b5114d2597587b5dd560671b139a5967c9e0e07e983",
  );
  assert(
    pin(profile) ===
      "e61fed34d686a28c5f50ef06a507b36648784e3019b3f2535a3bc0e8cc5b8ba8",
  );
  assert(
    data.snapshot.documents["companyOwnership/rices"].owner === profile.id,
  );
  const [owner] =
    await sql`select b.owner_id,clock_timestamp() at_time from zyra.businesses b join zyra.identities i on i.merchant_id=b.owner_id and i.provider='thirdweb' and i.subject=${profile.id} and i.revoked_at is null where b.slug='rices' and exists(select from zyra.import_map where source_path='@bootstrap/v1' and source_digest=${data.fingerprint})`;
  assert(owner);
  const [done] =
    await sql`select owner_id from zyra.businesses where slug='paintbus'`;
  if (done) {
    assert(done.owner_id === owner.owner_id);
    return verify(sql);
  }
  const binding = {
    id: paint.slug,
    instance: instance(paint),
    owner: profile.id,
    verifiedAt: new Date(owner.at_time).toISOString(),
  };
  const { snapshot, exceptions } = adaptLegacy({
    brands: [paint],
    companyOwnership: [binding],
    merchantProfiles: [{ ...profile, slug: paint.slug }],
    companyInvoices: data.holds
      .filter((x) => x.path.startsWith("companyInvoices/"))
      .map((x) => x.row),
  });
  assert(!exceptions.length);
  const { pool, close } = await localPostgres();
  try {
    const result = await importSnapshot(pool, snapshot, { fiatOnly: true });
    assert(
      result.confirmed === 26 &&
        result.gross.GHS === "333650" &&
        result.products === 24,
    );
    await pool.query(
      "update zyra.import_map set source_path='@operator-confirmed/paintbus' where source_path='companyOwnership/paintbus'",
    );
    const queries = [
      sql`set local time zone 'UTC'`,
      sql`select 1/((count(*)=1)::int) from (select b.id from zyra.businesses b join zyra.identities i on i.merchant_id=b.owner_id and i.provider='thirdweb' and i.subject=${profile.id} and i.revoked_at is null where b.slug='rices' and b.owner_id=${owner.owner_id} for share) verified`,
    ];
    for (const t of [
      "businesses",
      "books",
      "assets",
      "branches",
      "inventory_locations",
      "products",
      "stock_movements",
      "invoices",
      "invoice_items",
      "payments",
      "ledger_accounts",
      "journals",
      "postings",
      "import_map",
    ]) {
      const where =
        t === "stock_movements"
          ? "where reason='Reconstructed opening'"
          : t === "import_map"
            ? "where source_path not like 'merchantProfiles/%' and source_path<>'@rehearsal/v1'"
            : "";
      const {
        rows: [{ payload }],
      } = await pool.query(
        `select jsonb_agg(to_jsonb(r))::text payload from zyra.${t} r ${where}`,
      );
      assert(payload);
      if (t === "businesses") {
        queries.push(
          sql`insert into zyra.businesses select (jsonb_populate_record(null::zyra.businesses,(${payload}::jsonb->0)||jsonb_build_object('owner_id',${owner.owner_id}::uuid,'settings',jsonb_build_object('ownershipSource','operator-confirmed')))).*`,
        );
      } else
        queries.push(
          sql.query(
            `insert into zyra.${t} select * from jsonb_populate_recordset(null::zyra.${t},$1::jsonb)`,
            [payload],
          ),
        );
    }
    queries.push(
      sql`insert into zyra.audit_events(business_id,actor,action,subject) select id,'migration:operator','ownership.confirmed',owner_id::text from zyra.businesses where slug='paintbus'`,
      sql`set constraints all immediate`,
    );
    const book = (await pool.query("select book_id from zyra.products limit 1"))
      .rows[0].book_id;
    for (const t of [
      "products",
      "inventory_balances",
      "invoices",
      "invoice_items",
      "payments",
      "sales",
      "journals",
      "postings",
      "ledger_balances",
    ]) {
      const row = t === "sales" ? "to_jsonb(t)-'id'" : "to_jsonb(t)";
      const hash = `select encode(sha256(convert_to(string_agg(r,'|' order by r collate "C"),'UTF8')),'hex') hash from (select (${row})::text r from zyra.${t} t where book_id=$1) s`;
      const expected = (await pool.query(hash, [book])).rows[0].hash;
      assert(expected);
      queries.push(
        sql.query(`select 1/(((${hash})=$2)::int)`, [book, expected]),
      );
    }
    if (process.argv[2] !== "--apply") {
      await assert.rejects(
        transact(dst, [
          ...queries,
          sql`do $$begin raise exception 'Dry run' using errcode='Z5002';end$$`,
        ]),
        { code: "Z5002" },
      );
      console.log("Paint migration dry run passed");
      return;
    }
    await transact(dst, queries);
    await verify(sql);
  } finally {
    await close();
  }
}
async function verify(sql) {
  const [v] = await sql`select b.owner_id=r.owner_id linked,
 (select count(*)::int from zyra.products where book_id=k.id) products,
 (select count(*)::int from zyra.sales where book_id=k.id) sales,
 (select sum(amount)::text from zyra.payments where book_id=k.id and state='confirmed' and asset='GHS') pesewas,
 (select count(*)::int from zyra.journals where book_id=k.id) journals,
 (select sum(delta)=0 from zyra.postings where book_id=k.id) balanced,
 (select count(*)=1 from zyra.audit_events where business_id=b.id and action='ownership.confirmed') audited
 from zyra.businesses b join zyra.books k on k.business_id=b.id cross join zyra.businesses r where b.slug='paintbus' and r.slug='rices'`;
  assert.deepEqual(v, {
    linked: true,
    products: 24,
    sales: 26,
    pesewas: "333650",
    journals: 26,
    balanced: true,
    audited: true,
  });
  console.log("Paint verified", v);
}
run().catch((e) => {
  console.error(
    "Paint stopped",
    e.code,
    e.actual?.code,
    e.actual?.routine,
    e.routine,
    e.stack
      ?.split("\n")
      .filter((s) => s.includes("paint.mjs:"))
      .slice(0, 2),
  );
  process.exitCode = 1;
});
