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
    role: z.enum([
      "staff",
      "admin",
      "remove",
      "suspend",
      "reactivate",
      "cashier",
      "manager",
    ]),
  }),
});

export async function setAccess(db, ctx, command, key, user) {
  if (
    !["owner", "admin"].includes(ctx.role) ||
    !ctx.permissions.includes("staff.manage") ||
    !user?.emailVerified ||
    user.email?.toLowerCase() === command.email
  )
    throw new AccessError(403);
  const { email } = command;
  // Accept in-flight requests from the previous UI.
  const role =
    { cashier: "staff", manager: "admin" }[command.role] ?? command.role;
  const owner = ctx.role === "owner" && ctx.actor === ctx.owner;
  if (!owner && role === "admin") throw new AccessError(403);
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
  // Scope every target, including pending promotions, before changing access.
  const { rows } = await db.query(
    `select m.id,s.role,s.suspended from zyra.merchants m
     left join zyra.staff s on s.merchant_id=m.id and s.business_id=$1
       and (s.disabled_at is null or s.suspended)
     where lower(m.contact_email)=$2 and (s.role is not null or m.id=$3)`,
    [ctx.business, email, ctx.owner],
  );
  const target = rows[0];
  const pending = await db.query(
    `select role from zyra.staff_invitations where business_id=$1 and lower(email)=$2
     and accepted_at is null and revoked_at is null and expires_at>clock_timestamp() for update`,
    [ctx.business, email],
  );
  if (
    rows.length > 1 ||
    target?.id === ctx.owner ||
    target?.id === ctx.actor ||
    (!owner &&
      ((target && target.role !== "staff") ||
        pending.rows.some((v) => v.role !== "staff")))
  )
    throw new AccessError(403);

  const toggle = role === "suspend" || role === "reactivate";
  if (
    toggle &&
    (!target ||
      pending.rowCount ||
      target.suspended !== (role === "reactivate"))
  )
    throw new AccessError(409);
  if (role === "remove" && !target && !pending.rowCount)
    throw new AccessError(409);
  if (!toggle)
    await db.query(
      `update zyra.staff_invitations set revoked_at=clock_timestamp() where business_id=$1 and lower(email)=$2 and accepted_at is null and revoked_at is null`,
      [ctx.business, email],
    );
  if (target) {
    if (target.role === "admin" && role !== "reactivate")
      await db.query(
        `update zyra.staff_invitations set revoked_at=clock_timestamp()
         where business_id=$1 and invited_by=$2 and accepted_at is null and revoked_at is null`,
        [ctx.business, target.id],
      );
    await db.query(
      `update zyra.staff set disabled_at=case when $3='reactivate' then null else clock_timestamp() end,
       suspended=($3='suspend') where business_id=$1 and merchant_id=$2`,
      [ctx.business, target.id, role],
    );
  }
  if (!toggle && role !== "remove") {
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
    // Serialize activation with role changes and revocations in business order.
    const shops = await db.query(
      `select distinct business_id from zyra.staff_invitations where lower(email)=$1
       and accepted_at is null and revoked_at is null and expires_at>clock_timestamp() order by business_id`,
      [user.email.toLowerCase()],
    );
    if (!shops.rowCount) return;
    const ids = shops.rows.map((r) => r.business_id);
    for (const id of ids)
      await db.query("select pg_advisory_xact_lock(4103,hashtext($1))", [id]);
    const pending = await db.query(
      `select v.id,v.business_id,v.role,v.invited_by,b.owner_id from zyra.staff_invitations v
    join zyra.businesses b on b.id=v.business_id and (b.owner_id=v.invited_by or
      (v.role='staff' and zyra.can_staff(v.invited_by,b.id,'staff.manage')))
    where lower(v.email)=$1 and v.business_id=any($2::uuid[]) and v.accepted_at is null and v.revoked_at is null and v.expires_at>clock_timestamp()
    and b.settings->>'writeSandbox'='true' and not b.personal and not (b.settings ? 'ownershipReview')
    order by v.business_id for update of v`,
      [user.email.toLowerCase(), ids],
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
      if (v.invited_by === actor || v.owner_id === actor) continue;
      // A verified identity may have changed email since the invitation.
      const existing = await db.query(
        `select 1 from zyra.staff where business_id=$1 and merchant_id=$2
          and (disabled_at is null or suspended) for update`,
        [v.business_id, actor],
      );
      if (existing.rowCount) continue;
      await db.query(
        "update zyra.staff_invitations set accepted_at=clock_timestamp() where id=$1",
        [v.id],
      );
      await db.query(
        `insert into zyra.staff(business_id,merchant_id,role) values($1,$2,$3)
      on conflict(business_id,merchant_id) do update set disabled_at=null,suspended=false,role=excluded.role`,
        [v.business_id, actor, v.role],
      );
      await db.query(
        "insert into zyra.audit_events(business_id,actor,action,subject) values($1,$2,'staff.activated',$3)",
        [v.business_id, actor, v.id],
      );
    }
  });
}
