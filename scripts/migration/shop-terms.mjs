// Merchant invoice and stock terms only. No legacy source reads or application writes.
import assert from "node:assert/strict";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { target } from "./production.mjs";
import { transact } from "./branch.mjs";

async function migrate() {
  const dst = await target();
  assert(dst.existing);
  const { sql } = dst;
  const files = readMigrationFiles({ migrationsFolder: "drizzle" });
  const history = async () =>
    (await sql`select hash from drizzle.__drizzle_migrations order by id`).map(
      (r) => r.hash,
    );
  const hashes = await history();
  assert([19, 20].includes(hashes.length));
  assert.deepEqual(
    hashes,
    files.slice(0, hashes.length).map((f) => f.hash),
  );
  if (hashes.length === 20) {
    console.log("Shop terms migration already applied and verified");
    return;
  }
  if (process.argv[2] === "--check") return;
  const migration = files[19];
  const queries = [
    sql`set local lock_timeout='5s'`,
    sql`lock table drizzle.__drizzle_migrations in exclusive mode`,
    sql`select 1/((current_database()='neondb' and (select string_agg(hash,',' order by id) from drizzle.__drizzle_migrations)=${hashes.join(",")})::int)`,
    ...migration.sql.filter((s) => s.trim()).map((s) => sql.query(s)),
    sql`insert into drizzle.__drizzle_migrations(hash,created_at) values(${migration.hash},${migration.folderMillis})`,
    sql`select 1/((position('termsVersion' in pg_get_functiondef('zyra.staff_write(uuid,text,uuid,jsonb)'::regprocedure))>0)::int)`,
  ];
  const apply = process.argv[2] === "--apply";
  if (!apply) queries.push(sql`rollback`);
  await transact(dst, queries);
  assert.deepEqual(await history(), apply ? files.slice(0,20).map((f) => f.hash) : hashes);
  console.log(
    apply
      ? "Shop terms applied and verified"
      : "Shop terms rehearsed and rolled back",
  );
}
migrate().catch((e) => {
  console.error("Shop terms migration stopped", e.code ?? e.name, e.routine);
  process.exitCode = 1;
});
