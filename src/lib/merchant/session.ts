import { signInLink } from "./sign-in-link";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { verifyEOASignature } from "thirdweb/auth";
import { validOwner } from "../company-claim";
import { companyOwner } from "../company-ownership";
import { getFirestoreInstance } from "../firestore";

const cookie = "zyra-merchant";
const random = () => randomBytes(32).toString("hex");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const options = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/" };
const sessions = () => getFirestoreInstance().collection("merchantSessions");

// A TLS-terminating proxy can change both the host and protocol seen by Next.
// Bind the login message to the browser origin only after an exact match with
// the configured HTTPS app. Never trust arbitrary forwarded host headers.
export function originOf(request: Request) {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) {
    try {
      const app = new URL(configured);
      if (app.protocol === "https:" && request.headers.get("origin") === app.origin) return app.origin;
    } catch {
      // A malformed configuration grants no additional origins.
    }
  }
  // Next may normalize 127.0.0.1 to localhost. Keep the browser's port.
  const url = new URL(request.url);
  const host = request.headers.get("host") || url.host;
  return url.protocol + "//" + host.toLowerCase();
}

export function sameSite(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  return (!site || site === "same-origin") &&
    request.headers.get("origin") === originOf(request) &&
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";
}

function message(origin: string, owner: string, nonce: string) {
  return [origin, "Sign in to Zyra to manage your business, verification and invoices.",
    "This does not transfer funds.", "Account: " + owner, "Challenge: " + nonce].join("\n");
}

export async function challenge(request: Request, owner: string) {
  const nonce = Date.now() + "." + random();
  (await cookies()).set(cookie + "-challenge", nonce, { ...options, maxAge: 300 });
  return message(originOf(request), owner, nonce);
}

export async function login(request: Request, owner: string, signature: string) {
  const jar = await cookies();
  const nonce = jar.get(cookie + "-challenge")?.value;
  if (!nonce || !/^\d{13}\.[a-f0-9]{64}$/.test(nonce) ||
      Math.abs(Date.now() - Number(nonce.split(".")[0])) > 300000 ||
      typeof signature !== "string" || !/^0x[a-f0-9]{130}$/i.test(signature) ||
      !await verifyEOASignature({ address: owner, signature, message: message(originOf(request), owner, nonce) }).catch(() => false)) return false;
  const secret = random();
  const key = hash(nonce);
  // Atomic create consumes the nonce even if two login requests race.
  const version = (await signInLink(owner).get()).get("version") ?? null;
  await sessions().doc(key).create({ owner, version, digest: hash(secret), expiresAt: new Date(Date.now() + 8 * 3600000) });
  jar.delete(cookie + "-challenge");
  jar.set(cookie, key + "." + secret, { ...options, maxAge: 8 * 3600 });
  return true;
}

export async function sessionIdentity(request: Request, logout = false) {
  if (request.method !== "GET" && !sameSite(request)) return;
  const jar = await cookies();
  const value = jar.get(cookie)?.value;
  if (!value || !/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(value)) return;
  const [key, secret] = value.split(".");
  const ref = sessions().doc(key);
  const row = (await ref.get()).data();
  if (!row || row.digest !== hash(secret) || !validOwner(row.owner)) return;
  if (logout) {
    jar.delete(cookie);
    await ref.update({ digest: null });
    return;
  }
  if (!(row.expiresAt.toMillis() > Date.now())) return;
  // Linking and revocation both invalidate sessions from the previous binding.
  const link = (await signInLink(row.owner).get()).data();
  if ((link?.version ?? null) !== (row.version ?? null) || (link && !validOwner(link.owner))) return;
  return { signer: row.owner as string, owner: (link?.owner ?? row.owner) as string };
}

export async function sessionOwner(request: Request, slug?: unknown, logout = false) {
  const row = await sessionIdentity(request, logout);
  if (!row) return;
  if (slug != null && (typeof slug !== "string" || !slug || await companyOwner(slug) !== row.owner)) return;
  return row.owner;
}
