import { createHash, randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export class AccessError extends Error {
  constructor(public status: 401 | 403 | 409) {
    super(
      status === 401
        ? "Sign in to the test shop."
        : status === 409
          ? "Account changed. Reload the dashboard."
          : "Access unavailable for this business.",
    );
  }
}

export type Access = {
  session: string;
  actor: string;
  business: string;
  book: string;
  slug: string;
  name: string;
  owner: string;
  role: string;
  permissions: string[];
};

export async function transaction<T>(
  pool: Pool,
  task: (db: PoolClient) => Promise<T>,
) {
  const db = await pool.connect();
  try {
    await db.query("begin isolation level read committed");
    const result = await task(db);
    await db.query("commit");
    return result;
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    db.release();
  }
}

// Lock the session, verified identity, shop and active membership until the
// protected query commits. No actor, role or book is accepted from the client.
async function resolve(db: PoolClient, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new AccessError(401);
  const {
    rows: [ctx],
  } = await db.query<Access>(
    `
    select s.id as session,s.merchant_id actor,b.id business,b.name,b.slug,b.owner_id as owner,k.id book
    from zyra.merchant_sessions s
    join zyra.identities i on (i.provider,i.subject,i.merchant_id)=(s.provider,s.subject,s.merchant_id)
    join zyra.businesses b on b.id=s.business_id
    join zyra.books k on k.business_id=b.id and k.environment='test'
    where s.token_digest=$1 and s.revoked_at is null and s.expires_at>clock_timestamp()
    and i.revoked_at is null and i.verified_at<=clock_timestamp()
    and b.owner_verified_at<=clock_timestamp() and not b.personal
    and not (b.settings ? 'ownershipReview') and b.settings->>'writeSandbox'='true'
    for share of i,b,k`,
    [digest(token)],
  );
  if (!ctx) throw new AccessError(401);
  if (ctx.actor === ctx.owner) ctx.role = "owner";
  else {
    const {
      rows: [membership],
    } = await db.query(
      `select role from zyra.staff
      where merchant_id=$1 and business_id=$2 and disabled_at is null for share`,
      [ctx.actor, ctx.business],
    );
    if (!membership) throw new AccessError(403);
    ctx.role = membership.role;
  }
  const grants = await db.query(
    "select permission from zyra.role_permissions where role=$1 for share",
    [ctx.role],
  );
  ctx.permissions = grants.rows.map((row) => row.permission);
  if (!ctx.permissions.length) throw new AccessError(403);
  // Membership and identity triggers take the session lock last too.
  const active = await db.query(
    `select id from zyra.merchant_sessions where id=$1 and token_digest=$2
      and merchant_id=$3 and business_id=$4 and revoked_at is null
      and expires_at>clock_timestamp() for share`,
    [ctx.session, digest(token), ctx.actor, ctx.business],
  );
  if (!active.rowCount) throw new AccessError(401);
  return ctx;
}

// Call only after the server has verified the provider proof.
export function issueSession(
  pool: Pool,
  verified: { provider: string; subject: string },
  slug: string,
  previous = "",
) {
  return transaction(pool, (db) => createSession(db, verified, slug, previous));
}

export async function createSession(
  db: PoolClient,
  verified: { provider: string; subject: string },
  slug: string,
  previous = "",
) {
  const token = randomBytes(32).toString("hex");
  const result = await db.query(
    `insert into zyra.merchant_sessions
      (token_digest,provider,subject,merchant_id,business_id,expires_at)
      select $1,i.provider,i.subject,i.merchant_id,b.id,clock_timestamp()+interval '1 hour'
      from zyra.identities i cross join zyra.businesses b
      where i.provider=$2 and i.subject=$3 and i.revoked_at is null and b.slug=$4`,
    [digest(token), verified.provider, verified.subject, slug],
  );
  if (!result.rowCount) throw new AccessError(403);
  const ctx = await resolve(db, token);
  if (previous) await revoke(db, previous);
  return { token, session: ctx.session };
}

export async function revoke(db: Pool | PoolClient, token: string) {
  await db.query(
    "update zyra.merchant_sessions set revoked_at=clock_timestamp() where token_digest=$1 and revoked_at is null",
    [digest(token)],
  );
}

export function withMerchant<T>(
  pool: Pool,
  token: string,
  expected: string | undefined,
  task: (db: PoolClient, ctx: Access) => Promise<T>,
) {
  return transaction(pool, async (db) => {
    const ctx = await resolve(db, token);
    if (expected !== undefined && ctx.session !== expected)
      throw new AccessError(409);
    return task(db, ctx);
  });
}
