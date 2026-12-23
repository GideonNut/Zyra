import { readMigrationFiles } from "drizzle-orm/migrator";
import { neon } from "@neondatabase/serverless";
import assert from "node:assert/strict";
const project = "ancient-meadow-39132188",
  parent = "br-raspy-mountain-bo7t4r7s",
  name = "zyra-phase-3c";
async function api(path = "") {
  assert(process.env.NEON_API_KEY);
  const response = await fetch(
    "https://console.neon.tech/api/v2/projects/" + project + path,
    {
      redirect: "error",
      signal: AbortSignal.timeout(90000),
      headers: {
        Authorization: "Bearer " + process.env.NEON_API_KEY,
        "Content-Type": "application/json",
      },
    },
  );
  if (!response.ok) {
    console.error("Neon API", response.status);
    throw Error("API");
  }
  return response.json();
}
export async function branch({ configureReads = false } = {}) {
  assert.equal((await api()).project.org_id, "org-hidden-sunset-60034710");
  const { branches } = await api("/branches");
  assert(
    branches.some(
      (b) => b.default && b.name === "production" && b.id === parent,
    ),
  );
  const b = branches.find((b) => b.name === name);
  assert(
    b &&
      b.id !== parent &&
      !b.default &&
      b.id === "br-polished-star-boxmgtss" &&
      b.init_source === "parent-schema" &&
      b.name === name,
  );
  console.log("Rehearsal branch", b.id, b.current_state);
  const path = "/branches/" + b.id;
  const { endpoints } = await api(path + "/endpoints");
  const ep = endpoints.find(
    (e) => e.branch_id === b.id && e.type === "read_write",
  );
  assert(ep && ep.project_id === project);
  const { uri } = await api(
    "/connection_uri?branch_id=" +
      b.id +
      "&database_name=neondb&role_name=neondb_owner&pooled=false",
  );
  assert.equal(new URL(uri).hostname, ep.host);
  const sql = neon(uri);
  const [info] =
    await sql`select current_setting('neon.branch_id',true) as branch,current_database() as db,to_regnamespace('zyra')::text as schema`;
  console.log(info);
  assert.equal(info.db, "neondb");
  assert.equal(info.branch, b.id);
  if (configureReads) {
    const pooled = new URL(uri);
    pooled.hostname = ep.host.replace(".", "-pooler.");
    process.env.ZYRA_REHEARSAL_DATABASE_URL = pooled.href;
  }
  return { sql, id: b.id };
}

export async function transact({ sql, id }, queries) {
  const guard = sql`select 1/((current_setting('neon.branch_id')=${id})::int)`;
  return (
    await sql.transaction([guard, ...queries], {
      isolationLevel: "ReadCommitted",
    })
  ).slice(1);
}
export async function deploy(target) {
  const { sql } = target;
  // Phase 3C is pinned to its original schema. Never advance an existing branch implicitly.
  const files = readMigrationFiles({ migrationsFolder: "drizzle" }).slice(0, 9);
  assert.equal(files.length, 9);
  const [{ exists }] =
    await sql`select to_regclass('drizzle.__drizzle_migrations') is not null as exists`;
  if (!exists) {
    const queries = [
      sql`create schema drizzle`,
      sql`create table drizzle.__drizzle_migrations(id serial primary key, hash text not null, created_at bigint)`,
    ];
    for (const f of files) {
      for (const s of f.sql)
        if (s.replace(/--[^\n]*/g, "").trim()) queries.push(sql.query(s));
      queries.push(
        sql`insert into drizzle.__drizzle_migrations(hash,created_at) values(${f.hash},${f.folderMillis})`,
      );
    }
    await transact(target, queries);
  }
  const applied =
    await sql`select hash,created_at::text from drizzle.__drizzle_migrations order by id`;
  assert.deepEqual(
    applied,
    files.map((f) => ({ hash: f.hash, created_at: String(f.folderMillis) })),
  );
  const [counts] =
    await sql`select count(*) filter(where table_type='BASE TABLE')::int as tables,count(*) filter(where table_type='VIEW')::int as views from information_schema.tables where table_schema='zyra'`;
  console.log("Migrations", applied.length, counts);
  assert.deepEqual(counts, { tables: 56, views: 5 });
}
