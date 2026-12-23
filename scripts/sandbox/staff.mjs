import { randomBytes } from "node:crypto";
import { z } from "zod";
import {
  AccessError,
  digest,
  transaction,
} from "../../src/db/merchant-session.ts";

export const staffRequest = z.strictObject({
  key: z.uuidv4(),
  command: z.strictObject({
    action: z.literal("staff"),
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
    role: z.enum(["cashier", "inventory", "manager", "viewer", "remove"]),
  }),
});

export async function setAccess(db, ctx, command, key, user, config) {
  if (
    ctx.role !== "owner" ||
    !ctx.permissions.includes("staff.manage") ||
    !user?.emailVerified ||
    user.email === command.email
  )
    throw new AccessError(403);
  const { email, role } = command;
  if (role !== "remove" && config && !config.emails.has(email))
    throw new AccessError(403);
  const fingerprint = digest(
    JSON.stringify([ctx.business, ctx.actor, email, role]),
  );
  await db.query("select pg_advisory_xact_lock(4103,hashtext($1))", [
    ctx.business,
  ]);
  const logged = await db.query(
    "select subject from zyra.audit_events where id=$1",
    [key],
  );
  if (logged.rowCount) {
    if (logged.rows[0].subject !== fingerprint) throw new AccessError(409);
    return;
  }
  await db.query(
    `update zyra.staff_invitations set revoked_at=clock_timestamp() where business_id=$1 and email=$2 and accepted_at is null and revoked_at is null`,
    [ctx.business, email],
  );
  await db.query(
    `update zyra.staff s set disabled_at=clock_timestamp() from zyra.merchants m
   where s.business_id=$1 and s.merchant_id=m.id and s.disabled_at is null and m.contact_email=$2`,
    [ctx.business, email],
  );
  if (role !== "remove") {
    await db.query(
      `insert into zyra.staff_invitations(business_id,email,role,token_digest,invited_by,expires_at)
    values($1,$2,$3,$4,$5,clock_timestamp()+interval '48 hours')`,
      [ctx.business, email, role, digest(randomBytes(32)), ctx.actor],
    );
  }
  await db.query(
    "insert into zyra.audit_events(id,business_id,actor,action,subject) values($1,$2,$3,$4,$5)",
    [key, ctx.business, ctx.actor, "staff." + role, fingerprint],
  );
}

// The address comes from a verified Better Auth session. There is no public invite link.
export async function activateStaff(pool, user) {
  if (!user?.emailVerified || !user.id || !user.email)
    throw new AccessError(403);
  return transaction(pool, async (db) => {
    await db.query("select pg_advisory_xact_lock(4101,hashtext($1))", [
      user.id,
    ]);
    const pending = await db.query(
      `select v.id,v.business_id,v.role,v.invited_by from zyra.staff_invitations v
    join zyra.businesses b on b.id=v.business_id and b.owner_id=v.invited_by
    where v.email=$1 and v.accepted_at is null and v.revoked_at is null and v.expires_at>clock_timestamp()
    and b.settings->>'writeSandbox'='true' and not b.personal and not (b.settings ? 'ownershipReview')
    order by v.business_id for update of v`,
      [user.email],
    );
    if (!pending.rowCount) return;
    const identity = await db.query(
      "select merchant_id,revoked_at from zyra.identities where provider='better-auth' and subject=$1 for share",
      [user.id],
    );
    if (identity.rows[0]?.revoked_at) throw new AccessError(403);
    let actor = identity.rows[0]?.merchant_id;
    if (!actor) {
      actor = (
        await db.query(
          "insert into zyra.merchants(contact_email) values($1) returning id",
          [user.email],
        )
      ).rows[0].id;
      await db.query(
        "insert into zyra.identities(provider,subject,merchant_id,verified_at) values('better-auth',$1,$2,now())",
        [user.id, actor],
      );
    }
    for (const v of pending.rows) {
      if (v.invited_by === actor) throw new AccessError(403);
      await db.query(
        "update zyra.staff_invitations set accepted_at=clock_timestamp() where id=$1",
        [v.id],
      );
      await db.query(
        `insert into zyra.staff(business_id,merchant_id,role) values($1,$2,$3)
      on conflict(business_id,merchant_id) do update set disabled_at=null,role=excluded.role`,
        [v.business_id, actor, v.role],
      );
      await db.query(
        "insert into zyra.audit_events(business_id,actor,action,subject) values($1,$2,'staff.activated',$3)",
        [v.business_id, actor, v.id],
      );
    }
  });
}
