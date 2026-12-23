import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  copyFileSync,
} from "node:fs";
import { join } from "node:path";
import { userInfo } from "node:os";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

// Only instances created here can be passed to the rehearsal importer.
const localPools = new WeakSet();
export function assertLocal(pool) {
  if (!localPools.has(pool)) throw new Error("Disposable PostgreSQL required");
}
export async function localPostgres({
  baseline = false,
  profile = false,
} = {}) {
  let started = false;
  let pool;
  const dir = mkdtempSync("/tmp/zyra-ledger-");
  const data = join(dir, "db");
  const run = (bin, ...args) =>
    execFileSync(join(process.env.PG_BIN || "", bin), args, {
      env: { PATH: process.env.PATH, LC_ALL: "C" },
      stdio: "pipe",
    });

  const close = async () => {
    if (pool) {
      localPools.delete(pool);
      await pool.end();
    }
    if (started) run("pg_ctl", "-D", data, "stop");
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    run(
      "initdb",
      "-D",
      data,
      "--auth-local=peer",
      "--auth-host=reject",
      "-E",
      "UTF8",
    );
    run(
      "pg_ctl",
      "-D",
      data,
      "-l",
      join(dir, "log"),
      "-o",
      `-k ${dir} -h ''` +
        (profile
          ? " -c shared_preload_libraries=pg_stat_statements -c pg_stat_statements.track=all"
          : ""),
      "start",
    );
    started = true;
    pool = new pg.Pool({
      host: dir,
      user: userInfo().username,
      database: "postgres",
      port: 5432,
      ssl: false,
      options: "-c search_path=zyra,public",
    });

    if (profile) await pool.query("create extension pg_stat_statements");
    const db = drizzle(pool);
    const apply = () => migrate(db, { migrationsFolder: "drizzle" });
    if (baseline) {
      // Benchmark the previous release, then upgrade the same disposable data.
      const folder = join(dir, "baseline");
      mkdirSync(join(folder, "meta"), { recursive: true });
      const journal = JSON.parse(
        readFileSync("drizzle/meta/_journal.json", "utf8"),
      );
      journal.entries = journal.entries.filter((row) => row.idx <= (baseline === true ? 8 : baseline));
      writeFileSync(
        join(folder, "meta/_journal.json"),
        JSON.stringify(journal),
      );
      for (const { tag } of journal.entries)
        copyFileSync("drizzle/" + tag + ".sql", join(folder, tag + ".sql"));
      await migrate(db, { migrationsFolder: folder });
    } else await apply();
    localPools.add(pool);
    return { pool, db, close, apply };
  } catch (error) {
    await close();
    throw error;
  }
}
