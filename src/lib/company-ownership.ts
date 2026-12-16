import { createHash, randomBytes } from "node:crypto";
import { verifyEOASignature } from "thirdweb/auth";
import { getFirestoreInstance } from "./firestore";
import { claimMessage, validOwner, validSlug } from "./company-claim";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");

// Only Admin can mint an invitation. A slug, editable address or first visit
// alone never authorizes a wallet. Bind each record to the brand's lifetime.
async function ownership(slug: string, action: "read" | "invite" | "claim", token = "", owner = "") {
  if (!validSlug(slug)) return;
  const db = getFirestoreInstance();
  const ref = db.collection("companyOwnership").doc(slug);
  return db.runTransaction(async tx => {
    const brands = await tx.get(db.collection("brands").where("slug", "==", slug).limit(2));
    if (brands.size !== 1) return;
    const brand = brands.docs[0];
    const instance = brand.data?.()?.registrationId ?? [brand.id, brand.createTime.seconds, brand.createTime.nanoseconds].join(":");
    const row = (await tx.get(ref)).data();
    if (row && row.instance !== instance) return;
    if (action === "read") return validOwner(row?.owner) ? row?.owner as string : undefined;
    if (row?.owner) return;
    if (action === "invite") {
      tx.set(ref, { instance, hash: digest(token), expires: Date.now() + 86400000 });
      return token;
    }
    if (!row || row.hash !== digest(token) || !(row.expires > Date.now())) return;
    // Consuming an invitation removes its hash and expiry atomically.
    tx.set(ref, { instance, owner, verifiedAt: new Date().toISOString() });
    return owner;
  });
}

export const companyOwner = (slug: string) => ownership(slug, "read");
export const inviteOwner = (slug: string) => ownership(slug, "invite", randomBytes(32).toString("hex"));

export async function claimCompany(slug: string, owner: string, token: string, signature: string) {
  if (!validSlug(slug) || !validOwner(owner) || typeof token !== "string" ||
      !/^[a-f0-9]{64}$/.test(token) || typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) return false;
  const message = await claimMessage(slug, owner, token);
  if (!await verifyEOASignature({ address: owner, message, signature }).catch(() => false)) return false;
  return (await ownership(slug, "claim", token, owner)) === owner;
}
