import { assertLocal } from "../migration/local.mjs";
import { z } from "zod";
const hosted = new WeakMap();
export function shopConfig(pool) {
  const config = hosted.get(pool);
  if (!config) assertLocal(pool);
  return config;
}
export async function enableHosted(pool, env) {
  const origin = new URL(env.BETTER_AUTH_URL);
  const secret = env.BETTER_AUTH_SECRET;
  const key = env.ZYRA_PROFILE_KEY;
  if (
    origin.protocol !== "https:" ||
    origin.origin !== env.BETTER_AUTH_URL ||
    !secret ||
    secret.length < 32 ||
    !/^[0-9a-f]{64}$/i.test(key ?? "") ||
    secret === key
  )
    throw Error("Missing secure deployment settings");
  const emails = new Set(
    z
      .array(z.email())
      .min(1)
      .parse(
        (env.ZYRA_TEST_EMAILS ?? "")
          .split(",")
          .map((x) => x.trim().toLowerCase()),
      ),
  );
  const {
    rows: [row],
  } =
    await pool.query(`select current_setting('neon.branch_id',true) branch, current_database() db,
    exists(select from zyra.import_map where source_path='@bootstrap/v1') initialized`);
  if (
    row.branch !== "br-raspy-mountain-bo7t4r7s" ||
    row.db !== "neondb" ||
    !row.initialized
  )
    throw Error("Unexpected Neon database");
  const config = {
    origin: origin.origin,
    secret,
    profileKey: Buffer.from(key, "hex"),
    emails,
  };
  hosted.set(pool, config);
  return config;
}
