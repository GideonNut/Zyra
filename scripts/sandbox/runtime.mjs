import { assertLocal } from "../migration/local.mjs";
const hosted = new WeakMap();
export function shopConfig(pool) {
  const config = hosted.get(pool);
  if (!config) assertLocal(pool);
  return config;
}
// Decode only canonical encodings. Buffer.from alone silently truncates malformed input.
function profileKey(value) {
  if (typeof value !== "string") return;
  if (/^[0-9a-f]{64}$/i.test(value)) return Buffer.from(value, "hex");
  if (/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    const bytes = Buffer.from(value, "base64");
    if (bytes.length === 32 && bytes.toString("base64") === value) return bytes;
  }
}

export async function enableHosted(pool, env) {
  const origin = new URL(env.BETTER_AUTH_URL);
  const secret = env.BETTER_AUTH_SECRET;
  const key = profileKey(env.ZYRA_PROFILE_KEY);
  if (
    origin.protocol !== "https:" ||
    origin.origin !== env.BETTER_AUTH_URL ||
    !secret ||
    secret.length < 32 ||
    !key ||
    profileKey(secret)?.equals(key) ||
    Buffer.from(secret).equals(key)
  )
    throw Error("Missing secure deployment settings");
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
    profileKey: key,
  };
  hosted.set(pool, config);
  return config;
}
