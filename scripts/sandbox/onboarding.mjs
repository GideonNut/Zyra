import {
  randomUUID,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { z } from "zod";
import { shopConfig } from "./runtime.mjs";
import {
  AccessError,
  digest,
  transaction,
  createSession,
} from "../../src/db/merchant-session.ts";

export const slugField = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/);
const fields = z.strictObject({
  name: z.string().trim().min(2).max(80),
  slug: slugField.refine((value) => !["acme", "fruity-gold"].includes(value)),
  kind: z.enum(["individual", "registered"]),
  category: z.string().trim().min(1).max(60),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  phone: z
    .string()
    .max(40)
    .transform((v) => v.replace(/[ ()-]/g, ""))
    .pipe(z.string().regex(/^\+?\d{8,15}$/)),
});
function registration(provider) {
  return provider
    ? fields
    : fields.extend({ code: z.string().regex(/^[a-f0-9]{64}$/) });
}
const profile = z
  .strictObject({
    kind: fields.shape.kind,
    address: z
      .string()
      .trim()
      .min(5)
      .max(200)
      .regex(/\p{L}/u)
      .regex(/^[^\p{Cc}]+$/u),
    tin: z
      .string()
      .trim()
      .max(32)
      .toUpperCase()
      .regex(/^[A-Z0-9]+(?:[ -][A-Z0-9]+)*$/)
      .transform((value) => value.replace(/[ -]/g, "")),
  })
  .refine(
    ({ kind, tin }) =>
      kind === "individual"
        ? /^[A-Z]{3}\d{10}$/.test(tin)
        : /^(?=.*\d)[A-Z0-9]{8,20}$/.test(tin),
    { path: ["tin"] },
  );

// Disposable database only. Bind each encrypted payload to its business and type.
function seal(key, context, payload) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const bytes = Buffer.concat([
    iv,
    cipher.update(payload, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return "v1:" + bytes.toString("base64url");
}

function openDetails(key, context, envelope) {
  const bytes = Buffer.from(envelope.slice(3), "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([
    cipher.update(bytes.subarray(12, -16)),
    cipher.final(),
  ]).toString("utf8");
}

const decision = z.strictObject({
  code: z.string().max(128),
  sessionId: z.uuid(),
  eventId: z.uuid(),
  decision: z.enum(["approved", "declined", "expired"]),
});
export const localIdentity = (code) => ({
  provider: "local-test",
  subject: digest(code),
});
export class Conflict extends Error {}

async function audit(db, business, actor, action, subject) {
  await db.query(
    "insert into zyra.audit_events(business_id,actor,action,subject) values($1,$2,$3,$4)",
    [business, actor, action, subject],
  );
}

export function onboarding(pool, deliver, provider) {
  const config = shopConfig(pool);
  if (config && !provider) throw Error("Hosted verification required");
  const profileKey = config?.profileKey ?? randomBytes(32);
  const reviewer = randomBytes(32).toString("base64url");
  if (!provider) deliver("kyc-reviewer", reviewer);
  const reviewerDigest = digest(reviewer);

  async function signup(input, previous, user) {
    if (provider && !user?.emailVerified) throw new AccessError(401);
    const { code, slug, name, category, email, phone, kind } =
      registration(provider).parse(input);
    if (provider && email !== user.email) throw new AccessError(403);

    const identity = provider
      ? { provider: "better-auth", subject: user.id }
      : localIdentity(code);
    return transaction(pool, async (db) => {
      // Serialize first registration and retries for the same synthetic identity.
      await db.query("select pg_advisory_xact_lock(4101,hashtext($1))", [
        identity.subject,
      ]);
      const {
        rows: [existing],
      } = await db.query(
        `select b.id,b.slug,b.name,b.category,m.contact_email,m.phone,b.settings->>'businessKind' kind
     from zyra.identities i join zyra.merchants m on i.merchant_id=m.id
     left join zyra.businesses b on b.owner_id=m.id and not b.personal
     where i.provider=$1 and i.subject=$2 for share of i,m`,
        [identity.provider, identity.subject],
      );
      if (existing) {
        if (
          existing.slug !== slug ||
          existing.name !== name ||
          existing.category !== category ||
          existing.contact_email !== email ||
          existing.phone !== phone ||
          existing.kind !== kind
        )
          throw new Conflict("This registration is already in use.");
      } else {
        if (
          (
            await db.query(
              "select 1 from zyra.reserved_handles where slug=$1",
              [slug],
            )
          ).rowCount
        )
          throw new Conflict("Choose a different business handle.");
        const actor = randomUUID(),
          business = randomUUID(),
          book = randomUUID();
        await db.query(
          "insert into zyra.merchants(id,contact_email,phone) values($1,$2,$3)",
          [actor, email, phone],
        );
        await db.query(
          "insert into zyra.identities(provider,subject,merchant_id,verified_at) values($1,$2,$3,clock_timestamp())",
          [identity.provider, identity.subject, actor],
        );
        const claimed = await db.query(
          `insert into zyra.businesses(id,slug,registration_id,name,category,owner_id,owner_verified_at,branding,settings)
       values($1,$2,$3,$4,$5,$6,clock_timestamp(),$7,$8) on conflict(slug) do nothing`,
          [
            business,
            slug,
            "signup:" + randomUUID(),
            name,
            category,
            actor,
            { logo: "/zyra-logo.png" },
            {
              writeSandbox: true,
              businessKind: kind,
              cash: true,
              manual_mobile_money: true,
              kycWorkflow: provider?.workflow ?? "test-only",
            },
          ],
        );
        if (!claimed.rowCount)
          throw new Conflict("Choose a different business handle.");
        await db.query(
          "insert into zyra.books(id,business_id,environment) values($1,$2,'test')",
          [book, business],
        );
        await db.query(
          "insert into zyra.assets values($1,'GHS',2,'fiat','GHS')",
          [book],
        );
        await audit(db, business, actor, "sandbox.register", business);
      }
      return createSession(db, identity, slug, previous);
    });
  }

  // Only the separate local reviewer can supply a result. The browser's
  // merchant cookie and redirect parameters never authorize a decision.
  async function review(input) {
    const { code, sessionId, eventId, decision: state } = decision.parse(input);
    if (provider || digest(code) !== reviewerDigest) throw new AccessError(403);
    return transaction(pool, async (db) => {
      const {
        rows: [match],
      } = await db.query(
        `select s.merchant_id actor,b.id business
     from zyra.kyc_sessions s join zyra.businesses b on b.owner_id=s.merchant_id
     where s.didit_session=$1 and s.environment='test' and s.workflow='test-only'
     and b.settings->>'kycWorkflow'=s.workflow and b.settings->>'writeSandbox'='true'
     and not b.personal and not (b.settings ? 'ownershipReview') for share of b`,
        [sessionId],
      );
      if (!match) throw new AccessError(403);
      const current = await lockKyc(db, match.actor);
      const key = "sandbox:" + eventId;
      const {
        rows: [prior],
      } = await db.query(
        "select didit_session,decision from zyra.kyc_events where event_key=$1",
        [key],
      );
      if (prior) {
        if (prior.didit_session !== sessionId || prior.decision !== state)
          throw new Conflict("Decision reference already used.");
        return;
      }
      if (
        current?.didit_session !== sessionId ||
        !["pending", "approved"].includes(current.decision)
      )
        throw new Conflict("This verification is no longer active.");
      if (current.decision === state) return;
      await logDecision(db, match.actor, sessionId, state, key);
      await audit(
        db,
        match.business,
        "test-reviewer",
        "sandbox.kyc." + state,
        sessionId,
      );
    });
  }
  async function activate(db, ctx, input) {
    if (ctx.role !== "owner" || ctx.owner !== ctx.actor)
      throw new AccessError(403);
    const {
      rows: [row],
    } = await db.query(
      "select settings->>'businessKind' kind from zyra.businesses where id=$1",
      [ctx.business],
    );
    // Pre-seeded test stores have no signup form.
    if (!row.kind && !provider) return;
    await db.query("select pg_advisory_xact_lock(4102,hashtext($1))", [
      ctx.business,
    ]);
    const {
      rows: [saved],
    } = await db.query(
      "select encrypted_details from zyra.business_profiles where business_id=$1",
      [ctx.business],
    );
    if (!input && saved) return;
    const { tin, address, kind } = profile.parse({ ...input, kind: row.kind ?? input?.kind });
    const context = ctx.business + ":" + kind;
    const details = JSON.stringify({ tin, address });
    if (saved) {
      if (openDetails(profileKey, context, saved.encrypted_details) !== details)
        throw new Conflict("Payment details already submitted.");
      return;
    }
    const inserted = await db.query(
      "insert into zyra.business_profiles(business_id,kind,encrypted_details,tin_suffix) values($1,$2,$3,$4) on conflict do nothing returning business_id",
      [ctx.business, kind, seal(profileKey, context, details), tin.slice(-4)],
    );
    if (!inserted.rowCount) throw new Conflict("Refresh payment details.");
    if (!row.kind) {
      await db.query(
        "update zyra.businesses set settings=settings || jsonb_build_object('businessKind',$2::text) where id=$1",
        [ctx.business, kind],
      );
    }
    await audit(
      db,
      ctx.business,
      ctx.owner,
      "sandbox.payment_profile",
      ctx.business,
    );
  }
  return { signup, review, activate };
}

async function lockKyc(db, owner) {
  await db.query("select id from zyra.merchants where id=$1 for update", [
    owner,
  ]);
  const {
    rows: [current],
  } = await db.query(
    `select didit_session,decision from zyra.kyc_events
 where merchant_id=$1 and environment='test' and workflow='test-only'
 order by observed_at desc,(decision='approved') asc limit 1`,
    [owner],
  );
  return current;
}
async function logDecision(db, owner, id, state, key) {
  await db.query(
    `insert into zyra.kyc_events(merchant_id,environment,workflow,didit_session,decision,event_key,observed_at)
 values($1,'test','test-only',$2,$3,$4,clock_timestamp())`,
    [owner, id, state, key],
  );
}
export async function startKyc(db, ctx, previous) {
  if (ctx.role !== "owner" || ctx.actor !== ctx.owner)
    throw new AccessError(403);
  const current = await lockKyc(db, ctx.owner);
  if (current?.decision === "pending" || current?.decision === "approved")
    return;
  if ((current?.didit_session ?? null) !== previous)
    throw new Conflict("Refresh the verification status.");
  const id = randomUUID();
  await db.query(
    "insert into zyra.kyc_sessions(didit_session,merchant_id,environment,workflow) values($1,$2,'test','test-only')",
    [id, ctx.owner],
  );
  await logDecision(db, ctx.owner, id, "pending", "start:" + id);
  await audit(db, ctx.business, ctx.owner, "sandbox.kyc.started", id);
}
