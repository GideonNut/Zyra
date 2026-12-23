import { randomBytes } from "node:crypto";
import { verifyEOASignature } from "thirdweb/auth";
import { getFirestoreInstance } from "../firestore";
import { validOwner } from "../company-claim";
import { profiles } from "./profile";

export const signInLink = (address: string) =>
  getFirestoreInstance().collection("merchantSignIns").doc(address);

function grant(origin: string, owner: string, alias: string, nonce: string) {
  return [origin, "Authorize this additional sign-in to manage my Zyra account, business, invoices and verification.",
    "Owner: " + owner, "Additional sign-in: " + alias, "Challenge: " + nonce].join("\n");
}

export async function prepareLink(origin: string, owner: string, alias: string) {
  if (!validOwner(alias) || owner === alias) return;
  const nonce = randomBytes(32).toString("hex");
  await profiles().doc(owner).update({ pendingSignIn: { nonce, alias, expires: Date.now() + 300000 } });
  return grant(origin, owner, alias, nonce);
}

export async function linkLogin(origin: string, owner: string, alias: string, signatures: unknown) {
  if (!validOwner(alias) || owner === alias || !Array.isArray(signatures) || signatures.length !== 2) return false;
  const profile = profiles().doc(owner);
  const pending = (await profile.get()).get("pendingSignIn");
  if (!pending || pending.alias !== alias || !(pending.expires > Date.now())) return false;
  const message = grant(origin, owner, alias, pending.nonce);
  for (const [i, address] of [owner, alias].entries()) {
    const signature = signatures[i];
    if (typeof signature !== "string" || !/^0x[a-f0-9]{130}$/i.test(signature) ||
        !await verifyEOASignature({ address, signature, message }).catch(() => false)) return false;
  }
  return getFirestoreInstance().runTransaction(async tx => {
    const current = (await tx.get(profile)).data();
    if (!current?.slug || current.additionalLogin || current.pendingSignIn?.nonce !== pending.nonce ||
        pending.expires <= Date.now() || (await tx.get(signInLink(owner))).exists ||
        (await tx.get(signInLink(alias))).exists || (await tx.get(profiles().doc(alias))).exists ||
        !(await tx.get(getFirestoreInstance().collection("companyOwnership").where("owner", "==", alias).limit(1))).empty) return false;
    tx.create(signInLink(alias), { owner, version: randomBytes(32).toString("hex") });
    tx.update(profile, { additionalLogin: alias, pendingSignIn: null });
    return true;
  });
}

export async function unlinkLogin(owner: string) {
  return getFirestoreInstance().runTransaction(async tx => {
    const profile = profiles().doc(owner);
    const alias = (await tx.get(profile)).get("additionalLogin");
    if (!validOwner(alias) || (await tx.get(signInLink(alias))).get("owner") !== owner) return false;
    tx.delete(signInLink(alias));
    tx.update(profile, { additionalLogin: null, pendingSignIn: null });
    return true;
  });
}
