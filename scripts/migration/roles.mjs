// Merchant roles only. No legacy source reads or application writes.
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
  assert([18, 19, 20].includes(hashes.length));
  assert.deepEqual(
    hashes,
    files.slice(0, hashes.length).map((f) => f.hash),
  );
  if (hashes.length >= 19) {
    console.log("Merchant roles migration already applied and verified");
    return;
  }
  const counts =
    await sql`select role,count(*) as memberships from zyra.staff group by role`;
  console.log("Existing memberships by role", counts);
  const [summary] = await sql`select count(distinct owner_id) owners,
    (select count(*) from zyra.staff_invitations where accepted_at is null and revoked_at is null
     and expires_at>now()) pending from zyra.businesses`;
  console.log("Existing owners and open invitations", summary);
  if (process.argv[2] === "--check") return;
  const migration = files[18];
  const queries = [
    sql`set local lock_timeout='5s'`,
    sql`lock table drizzle.__drizzle_migrations in exclusive mode`,
    sql`select 1/((current_database()='neondb' and (select string_agg(hash,',' order by id) from drizzle.__drizzle_migrations)=${hashes.join(",")})::int)`,
    ...migration.sql.filter((s) => s.trim()).map((s) => sql.query(s)),
    sql`insert into drizzle.__drizzle_migrations(hash,created_at) values(${migration.hash},${migration.folderMillis})`,
    sql`select 1/((not exists(select from zyra.staff where role in ('cashier','manager'))
      and not exists(select from zyra.staff_invitations where role in ('cashier','manager'))
      and exists(select from zyra.role_permissions where role='admin' and permission='staff.manage')
      and not exists(select from zyra.role_permissions where role='staff' and permission in ('reports.read','staff.manage','shifts.close')))::int)`,
  ];
  const apply = process.argv[2] === "--apply";
  if (!apply) queries.push(sql`rollback`);
  await transact(dst, queries);
  assert.deepEqual(await history(), apply ? files.slice(0,19).map((f) => f.hash) : hashes);
  console.log(
    apply
      ? "Merchant roles applied and verified"
      : "Merchant roles rehearsed and rolled back",
  );
}
migrate().catch((e) => {
  console.error("Role migration stopped", e.code ?? e.name, e.routine);
  process.exitCode = 1;
});
