import { Keypair, StrKey } from "@stellar/stellar-sdk/base";
import { verifyEOASignature } from "thirdweb/auth";
import { authorizedWallet } from "@/lib/merchant-wallet-store";
import { getStellarNetwork } from "@/lib/stellar";
import { bindingMessage } from "@/lib/testnet-wallet";
import { createHash } from "node:crypto";

const deny = () => Response.json({ error: "Invalid wallet proof" }, { status: 403 });
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

// All requests are Testnet only. A registration cannot replace an existing receiver.
export async function POST(request: Request) {
  if (getStellarNetwork() !== "testnet") return deny();
  try {
    const { action, owner, slug, backup, signature, proof, token } = await request.json();
    const ref = await authorizedWallet(owner, slug);
    if (!ref) {
      return Response.json({ error: "Company owner required" }, { status: 403 });
    }
    if (action === "lookup") {
      const doc = await ref.get();
      return Response.json({ receiver: doc.data()?.receiver ?? null });
    }
    if (typeof token !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(token)) return deny();
    if (action === "recover") {
      const data = (await ref.get()).data();
      if (!data || data.tokenHash !== tokenHash(token)) return deny();
      const { receiver, encrypted, nonce } = data;
      return Response.json({ receiver, encrypted, nonce }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action !== "register" || !backup || typeof signature !== "string" ||
      typeof proof !== "string") return deny();
    const { receiver, encrypted, nonce } = backup;
    if (typeof receiver !== "string" || !StrKey.isValidEd25519PublicKey(receiver) ||
      typeof encrypted !== "string" || !/^[A-Za-z0-9+/]{64}$/.test(encrypted) ||
      typeof nonce !== "string" || !/^[A-Za-z0-9+/]{16}$/.test(nonce)) return deny();
    const message = await bindingMessage(owner, slug ? "company:" + slug : "personal", backup, token);
    const valid = await verifyEOASignature({ address: owner, signature, message }).catch(() => false);
    if (!valid || !Keypair.fromPublicKey(receiver).verify(Buffer.from(message), Buffer.from(proof, "base64"))) {
      return deny();
    }
    await ref.create({ receiver, encrypted, nonce, tokenHash: tokenHash(token) });
    return Response.json({ receiver });
  } catch {
    return Response.json({ error: "Unable to save or load wallet. Retry setup." }, { status: 409 });
  }
}
