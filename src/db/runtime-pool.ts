import { attachDatabasePool } from "@vercel/functions";
import { Pool } from "pg";

let pool: Pool | undefined;

// Lazy so builds and existing Firestore routes don't need database credentials.
export function getPostgres() {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is missing");

  pool = new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 5000,
    connectionTimeoutMillis: 10000,
    query_timeout: 15000,
  });
  pool.on("error", () => console.error("Idle PostgreSQL connection failed"));
  attachDatabasePool(pool);
  return pool;
}
