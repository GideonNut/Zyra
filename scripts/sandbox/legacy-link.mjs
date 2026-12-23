import { createHmac, randomUUID } from "node:crypto";
import { verifyEOASignature } from "thirdweb/auth";
import { z } from "zod";
import {
  AccessError,
  transaction,
  createSession,
} from "../../src/db/merchant-session.ts";

const request = z.strictObject({
  owner: z.string().regex(/^0x[0-9a-f]{40}$/),
  kind: z.enum(["individual", "registered"]),
});
const proof = request.extend({
  time: z.number().int(),
  nonce: z.uuid(),
  signature: z.string().regex(/^0x[0-9a-f]{130}$/i),
});

// One-time migration after verified email login. Never bind from a contact field.
export function legacyLink(pool, { origin, secret, workflow }) {
  function message(user, { owner, kind, time, nonce }) {
    const tag = createHmac("sha256", secret)
      .update(
        JSON.stringify([
          "legacy-link",
          origin,
          user.id,
          user.email,
          owner,
          kind,
          time,
          nonce,
        ]),
      )
      .digest("hex");
    return [
      origin,
      "Authorize " + user.email + " to manage all my existing Zyra businesses.",
      "Original account: " + owner,
      "Business type: " + kind,
      "No transfer or spending permission.",
      "Issued: " + new Date(time).toISOString(),
      "Challenge: " + tag,
    ].join("\n");
  }
  return async function link(user, input, previous) {
    if (!user?.emailVerified || !user.id || !user.email)
      throw new AccessError(403);
    if (!input.signature) {
      const fields = {
        ...request.parse(input),
        time: Date.now(),
        nonce: randomUUID(),
      };
      return { ...fields, message: message(user, fields) };
    }
    const fields = proof.parse(input);
    const age = Date.now() - fields.time;
    if (
      age < 0 ||
      age > 300000 ||
      !(await verifyEOASignature({
        address: fields.owner,
        signature: fields.signature,
        message: message(user, fields),
      }).catch(() => false))
    )
      throw new AccessError(403);
    return transaction(pool, async (db) => {
      await db.query("select pg_advisory_xact_lock(4101,hashtext($1))", [
        user.id,
      ]);
      const {
        rows: [actor],
      } = await db.query(
        `select m.id from zyra.identities i join zyra.merchants m on m.id=i.merchant_id
     join zyra.import_map p on p.target_table='merchants' and p.target_key=m.id::text and p.source_path='merchantProfiles/'||i.subject
     where i.provider='thirdweb' and i.subject=$1 and i.revoked_at is null and i.verified_at<=now() for update of m,i`,
        [fields.owner],
      );
      if (!actor) throw new AccessError(403);
      const used = await db.query(
        "select 1 from zyra.identities where provider='better-auth' and (merchant_id=$1 or subject=$2)",
        [actor.id, user.id],
      );
      if (used.rowCount) throw new AccessError(409);
      const { rows } = await db.query(
        `select b.id,b.slug,k.id book from zyra.businesses b join zyra.books k on k.business_id=b.id and k.environment='test'
     where b.owner_id=$1 and not b.personal and not (b.settings ? 'ownershipReview') and b.owner_verified_at<=now()
     and not exists(select from zyra.books l where l.business_id=b.id and l.environment='live')
     order by b.created_at for update of b`,
        [actor.id],
      );
      if (!rows.length) throw new AccessError(403);
      await db.query(
        "insert into zyra.identities(provider,subject,merchant_id,verified_at) values('better-auth',$1,$2,now())",
        [user.id, actor.id],
      );
      await db.query("update zyra.merchants set contact_email=$1 where id=$2", [
        user.email,
        actor.id,
      ]);
      for (const row of rows) {
        await db.query(
          "update zyra.businesses set settings=settings || $1::jsonb where id=$2",
          [
            JSON.stringify({
              writeSandbox: true,
              cash: true,
              manual_mobile_money: true,
              businessKind: fields.kind,
              kycWorkflow: workflow,
            }),
            row.id,
          ],
        );
        await db.query(
          "update zyra.products set sku='legacy-'||id::text where book_id=$1 and sku is null",
          [row.book],
        );
        await db.query(
          "insert into zyra.audit_events(business_id,actor,action,subject) values($1,$2,'legacy.email_linked',$3)",
          [row.id, actor.id, user.id],
        );
      }
      return createSession(
        db,
        { provider: "better-auth", subject: user.id },
        rows[0].slug,
        previous,
      );
    });
  };
}
