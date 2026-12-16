import { authorizedWallet } from "@/lib/merchant-wallet-store";
import { sessionOwner } from "@/lib/merchant/session";
import { validOwner, validSlug } from "@/lib/company-claim";
import { getStellarNetwork } from "@/lib/stellar";
import { provision } from "@/lib/testnet-custody";
import { createHash, timingSafeEqual } from "node:crypto";

export const maxDuration = 60;
const reply = (data: object, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const deny = () => reply({ error: "Access denied" }, 403);

export async function POST(request: Request) {
  if (getStellarNetwork() !== "testnet") return deny();
  try {
    const { action, owner, slug, token } = await request.json();
    if (!validOwner(owner) || (slug !== "" && !validSlug(slug)) ||
        await sessionOwner(request) !== owner) return deny();
    const ref = await authorizedWallet(owner, slug);
    if (!ref) return deny();
    if (action === "provision") return reply(await provision(ref));

    // Only existing browser-encrypted wallets have a recovery token.
    if (action !== "recover" || typeof token !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(token)) return deny();
    const data = (await ref.get()).data();
    if (!data || data.format !== undefined || !/^[a-f0-9]{64}$/.test(data.tokenHash) ||
        !timingSafeEqual(Buffer.from(data.tokenHash, "hex"), createHash("sha256").update(token).digest())) return deny();
    const { receiver, encrypted, nonce } = data;
    return reply({ receiver, encrypted, nonce });
  } catch {
    return reply({ error: "Payment setup unavailable. Retry in a minute." }, 503);
  }
}
