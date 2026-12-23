// One-time bootstrap. Refuse an existing database, partial import or changed source.
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { neon } from "@neondatabase/serverless";
import { StrKey } from "@stellar/stellar-sdk";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { inventory, summarize } from "./inventory.mjs";
import { localPostgres } from "./local.mjs";
import { importSnapshot } from "./import.mjs";
import { adaptLegacy } from "./legacy.mjs";
import { digest } from "./normalize.mjs";
import { transact } from "./branch.mjs";

const id = "br-raspy-mountain-bo7t4r7s";
const migrations = readMigrationFiles({ migrationsFolder: "drizzle" });
const tables = [
  "merchants",
  "identities",
  "businesses",
  "books",
  "assets",
  "wallets",
  "import_map",
  "migration_review",
  "reserved_handles",
];
const signature = (t) =>
  `select encode(sha256(convert_to(coalesce(string_agg(to_jsonb(r)::text, '|' order by to_jsonb(r)::text collate "C"),''),'UTF8')),'hex') hash from zyra.${t} r`;
export async function target() {
  assert(process.env.NEON_BRANCH_ID === id && migrations.length === 16);
  const url = new URL(process.env.DATABASE_URL_UNPOOLED);
  assert(
    url.hostname.endsWith(".neon.tech") && !url.hostname.includes("-pooler."),
  );
  const sql = neon(url.href);
  const [row] =
    await sql`select current_setting('neon.branch_id') branch,current_database() db,to_regnamespace('zyra')::text existing`;
  assert(row.branch === id && row.db === "neondb");
  return { id, sql, existing: !!row.existing };
}
export async function source() {
  const data = await inventory();
  const { docs: d } = data;
  const summary = summarize(data);
  assert(summary.ownership.verifiedBusinesses === 2 && d.brands.length === 8);
  assert(
    d.companyInvoices.length === 26 &&
      d.companyInvoices.every(
        (r) => r.companySlug === "paintbus" && r.paymentMethod === "cash",
      ),
  );
  assert(
    summary.fiat.manualGhsMinor === "333650" &&
      summary.inventory.items === 24 &&
      summary.inventory.unmatchedLines === 0,
  );
  const paint = d.brands.find((b) => b.slug === "paintbus");
  assert(paint.inventory.items.length === 24);
  const { snapshot } = adaptLegacy({
    brands: d.brands,
    companyOwnership: d.companyOwnership,
    merchantProfiles: d.merchantProfiles,
    companyInvoices: d.companyInvoices,
    mobileMoneyInvoices: d.mobileMoneyInvoices,
  });
  assert(
    snapshot &&
      Object.keys(snapshot.documents).length === 6 &&
      !snapshot.documents["brands/paintbus"],
  );
  const wallets = d.stellarTestnetMerchantWallets.filter((w) => {
    const [owner, slug, ...rest] = w.id.split(":");
    return (
      slug &&
      !rest.length &&
      snapshot.documents["companyOwnership/" + slug]?.owner === owner &&
      StrKey.isValidEd25519PublicKey(w.receiver)
    );
  });
  assert(
    wallets.length === 2 && new Set(wallets.map((w) => w.receiver)).size === 2,
  );
  const holds = [];
  function hold(table, row, reason) {
    holds.push({ path: table + "/" + row.id, reason, row });
  }
  hold("brands", paint, "missing_ownership");
  for (const row of d.companyInvoices)
    hold("companyInvoices", row, "missing_ownership");
  for (const table of [
    "mobileMoneyInvoices",
    "thirdwebPaymentLinks",
    "paymentLinkFees",
    "paymentLinkBreakdown",
    "zyraTestnetInvoiceRegistry",
    "cctpTestnet",
  ]) {
    for (const row of d[table]) hold(table, row, "reconciliation");
  }
  const handles = d.brands.map((b) => b.slug.toLowerCase()).sort();
  const fingerprint = digest({
    snapshot,
    wallets,
    holds,
    handles,
    profiles: d.merchantProfiles,
    receivers: d.stellarTestnetMerchantWallets,
  });
  console.log(
    "Source",
    data.readTime,
    "verified businesses",
    2,
    "public receivers",
    wallets.length,
    "review projections",
    holds.length,
  );
  return {
    profiles: d.merchantProfiles,
    snapshot,
    wallets,
    holds,
    handles,
    fingerprint,
    readTime: data.readTime,
  };
}
async function prepare(data) {
  const { pool, close } = await localPostgres();
  try {
    const result = await importSnapshot(pool, data.snapshot, {
      fiatOnly: true,
    });
    assert(result.confirmed === 0 && result.products === 0);
    await pool.query(
      "delete from zyra.import_map where source_path='@rehearsal/v1'",
    );
    for (const w of data.wallets) {
      const [owner, slug] = w.id.split(":");
      const inserted = await pool.query(
        `with added as (
 insert into zyra.wallets(book_id,network,provider,address,created_at)
 select b.id,'stellar:testnet','legacy',$3,$4 from zyra.books b join zyra.businesses c on c.id=b.business_id
 join zyra.identities i on i.merchant_id=c.owner_id where i.subject=$1 and c.slug=$2 and b.environment='test' returning id)
 insert into zyra.import_map(source_path,target_table,target_key,source_digest)
 select $5,'wallets',id::text,$6 from added`,
        [
          owner,
          slug,
          w.receiver,
          w.created,
          "stellarTestnetMerchantWallets/" + w.id,
          digest(w),
        ],
      );
      assert(inserted.rowCount === 1);
    }
    for (const { path, reason, row } of data.holds)
      await pool.query(
        "insert into zyra.migration_review values($1,$2,$3,$4,$5)",
        [path, reason, data.readTime, row, digest(row)],
      );
    await pool.query(
      "insert into zyra.reserved_handles select unnest($1::text[])",
      [data.handles],
    );
    await pool.query("insert into zyra.import_map values($1,$2,$3,$4)", [
      "@bootstrap/v1",
      "snapshot",
      data.readTime,
      data.fingerprint,
    ]);
    const batch = [];
    for (const t of tables) {
      const {
        rows: [{ payload }],
      } = await pool.query(
        `select jsonb_agg(to_jsonb(r))::text payload from zyra.${t} r`,
      );
      assert(payload);
      batch.push({
        t,
        payload,
        hash: (await pool.query(signature(t))).rows[0].hash,
      });
    }
    return batch;
  } finally {
    await close();
  }
}
async function run() {
  const dst = await target();
  const { sql } = dst;
  const data = await source();
  if (dst.existing) {
    const [state] =
      await sql`select source_digest from zyra.import_map where source_path='@bootstrap/v1'`;
    assert(state?.source_digest === data.fingerprint, "Source drift");
    const applied =
      await sql`select hash from drizzle.__drizzle_migrations order by id`;
    assert.deepEqual(
      applied.map((x) => x.hash),
      migrations.map((f) => f.hash),
    );
    const [counts] =
      await sql`select (select count(*) from zyra.businesses) businesses,(select count(*) from zyra.wallets) receivers,(select count(*) from zyra.migration_review) held,(select count(*) from zyra.journals) journals`;
    console.log("Source and migration hashes matched", counts);
    return;
  }
  const batch = await prepare(data);
  const queries = [
    sql`set local search_path=public,pg_catalog`,
    sql`set local time zone 'UTC'`,
    sql`create schema drizzle`,
    sql`create table drizzle.__drizzle_migrations(id serial primary key,hash text not null,created_at bigint)`,
  ];
  for (const f of migrations) {
    for (const statement of f.sql)
      if (statement.replace(/--[^\n]*/g, "").trim())
        queries.push(sql.query(statement));
    queries.push(
      sql`insert into drizzle.__drizzle_migrations(hash,created_at) values(${f.hash},${f.folderMillis})`,
    );
  }
  for (const { t, payload } of batch)
    queries.push(
      sql.query(
        `insert into zyra.${t} select * from jsonb_populate_recordset(null::zyra.${t},$1::jsonb)`,
        [payload],
      ),
    );
  queries.push(sql`set constraints all immediate`);
  for (const { t, hash } of batch)
    queries.push(sql.query(`select 1/(((${signature(t)})=$1)::int)`, [hash]));
  queries.push(
    sql`select 1/((not exists(select from zyra.journals) and not exists(select from zyra.businesses where settings ? 'writeSandbox') and (select count(*) from zyra.businesses)=2)::int)`,
  );
  if (process.argv[2] !== "--apply") {
    await assert.rejects(
      transact(dst, [
        ...queries,
        sql`do $$begin raise exception 'Dry run' using errcode='Z5001';end$$`,
      ]),
      { code: "Z5001" },
    );
    assert(!(await target()).existing);
    console.log("PASS rollback, no target changes");
    return;
  }
  assert((await source()).fingerprint === data.fingerprint);
  await transact(dst, queries);
  console.log(
    "Committed",
    migrations.length,
    "migrations and",
    batch.length,
    "verified tables",
  );
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  run().catch((e) => {
    console.error(
      "Bootstrap stopped",
      e.code,
      e.actual?.code,
      e.actual?.routine,
      e.routine,
      e.stack
        ?.split("\n")
        .filter((s) => s.includes("production.mjs:"))
        .slice(0, 2),
    );
    process.exitCode = 1;
  });
