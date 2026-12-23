import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { slugField, localIdentity } from "./onboarding.mjs";
import { fixture } from "../migration/fixture-3e.mjs";
import { assertLocal } from "../migration/local.mjs";
import {
  AccessError,
  digest,
  issueSession,
  revoke,
} from "../../src/db/merchant-session.ts";

// The local proof substitutes for external identity verification only.
// Subjects, business memberships, permissions and sessions resolve in SQL.
export async function accounts(pool, deliver) {
  assertLocal(pool);
  const proofs = new Map();

  function register(label, subject) {
    const code = randomBytes(32).toString("base64url");
    proofs.set(digest(code), { provider: "thirdweb", subject });
    deliver(label, code);
  }
  for (const slug of ["accra", "kumasi"]) {
    const shop = fixture({ slug });
    for (const args of shop.seed) await pool.query(...args);
    await pool.query("update zyra.businesses set name=$1 where id=$2", [
      slug === "accra" ? "Accra shop" : "Kumasi shop",
      shop.business,
    ]);

    register(slug + "-owner", shop.owner);
  }
  for (const role of ["cashier", "viewer", "inventory", "manager"]) {
    const id = randomUUID(),
      subject = "0x" + randomBytes(20).toString("hex");
    await pool.query("insert into zyra.merchants(id) values($1)", [id]);
    await pool.query(
      "insert into zyra.identities(provider,subject,merchant_id,verified_at) values('thirdweb',$1,$2,now())",
      [subject, id],
    );
    await pool.query(
      "insert into zyra.staff(business_id,merchant_id,role) select id,$1,$2 from zyra.businesses where slug='accra'",
      [id, {cashier:"staff",manager:"admin"}[role] ?? role],
    );
    if (role === "cashier")
      await pool.query(
        "insert into zyra.staff(business_id,merchant_id,role) select id,$1,'viewer' from zyra.businesses where slug='kumasi'",
        [id],
      );
    register(role, subject);
  }
  async function login(body, previous) {
    const { code, slug } = z
      .strictObject({
        code: z.string().max(128),
        slug: slugField,
      })
      .parse(body);
    const verified =
      proofs.get(digest(code)) ??
      (/^[a-f0-9]{64}$/.test(code) ? localIdentity(code) : null);
    if (!verified) throw new AccessError(401);
    return issueSession(pool, verified, slug, previous);
  }
  return { login, logout: (token) => revoke(pool, token) };
}
