// Only advance a reconciled bootstrap. Never create a database, change
// providers, or run DDL from a web request or a Vercel build.
import assert from "node:assert/strict";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { source, target } from "./production.mjs";
import { transact } from "./branch.mjs";
async function migrate() {
  const dst = await target();
  assert(dst.existing);
  const { sql } = dst;
  const files = readMigrationFiles({ migrationsFolder: "drizzle" }).slice(0,18);
  const history = async () =>
    (await sql`select hash from drizzle.__drizzle_migrations order by id`).map(
      (x) => x.hash,
    );
  const hashes = await history();
  assert([16, 18, 19].includes(hashes.length));
  assert.deepEqual(
    hashes.slice(0,18),
    files.slice(0, hashes.length).map((f) => f.hash),
  );
  if (hashes.length >= 18) {
    console.log("Checkout migrations verified");
    return;
  }
  const { fingerprint } = await source();
  const queries = [
    sql`set local lock_timeout='5s'`,
    sql`lock table drizzle.__drizzle_migrations in exclusive mode`,
    sql`select 1/((current_database()='neondb' and (select string_agg(hash,',' order by id) from drizzle.__drizzle_migrations)=${hashes.join(",")} and exists(select from zyra.import_map where source_path='@bootstrap/v1' and source_digest=${fingerprint}))::int)`,
  ];
  for (const f of files.slice(16)) {
    for (const stmt of f.sql) if (stmt.trim()) queries.push(sql.query(stmt));
    queries.push(
      sql`insert into drizzle.__drizzle_migrations(hash,created_at) values(${f.hash},${f.folderMillis})`,
    );
  }
  queries.push(
    sql`select 1/((to_regclass('zyra.payment_jobs') is not null and to_regclass('zyra.checkout_reference') is not null and (select count(*) from zyra.journals)=26)::int)`,
  );
  const apply = process.argv[2] === "--apply";
  if (!apply) queries.push(sql`rollback`);
  await transact(dst, queries);
  assert.deepEqual(await history(), apply ? files.map((f) => f.hash) : hashes);
  console.log(
    apply
      ? "Neon checkout migrations applied and verified"
      : "Neon checkout DDL validated and rolled back",
  );
}
migrate().catch((e) => {
  console.error("Checkout migration stopped", e.code ?? e.name, e.routine);
  process.exitCode = 1;
});
