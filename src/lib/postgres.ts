import "server-only";
import { neon } from "@neondatabase/serverless";
import { getPostgres } from "@/db/runtime-pool";
// HTTPS-only environments cannot open a PostgreSQL socket. Use the same
// read-only probe on either transport and verify the branch when configured.
export async function checkPostgres() {
  const url = process.env.DATABASE_URL;
  if (!url) return false;
  const query =
    "SELECT 1 AS ok, current_setting('neon.branch_id', true) AS branch";
  const rows =
    process.env.NEON_HTTP === "true"
      ? await neon(url, {
          fetchOptions: {
            cache: "no-store",
            signal: AbortSignal.timeout(15000),
          },
        }).query(query, [])
      : (await getPostgres().query(query)).rows;
  const expected = process.env.NEON_BRANCH_ID;
  return rows[0]?.ok === 1 && (!expected || rows[0].branch === expected);
}

export async function readNeonOverview(query: string) {
  const url = process.env.DATABASE_URL;
  if (!url) throw Error("Missing Neon connection");
  const sql = neon(url, {
    fetchOptions: { cache: "no-store", signal: AbortSignal.timeout(15000) },
  });
  const [, rows] = await sql.transaction(
    [
      sql`select 1/((current_setting('neon.branch_id')='br-raspy-mountain-bo7t4r7s' and current_database()='neondb')::int)`,
      sql.query(query, []),
    ],
    { readOnly: true },
  );
  return rows;
}
