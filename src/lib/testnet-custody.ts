import { Keypair, StrKey } from "@stellar/stellar-sdk/base";
import { openSeed, protectSeed, targetFormat } from "@/lib/testnet-key-protection";
import type { DocumentReference } from "firebase-admin/firestore";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { getUsdcIssuer } from "@/lib/stellar";
import { activate, ready } from "@/lib/testnet-wallet";

const issuer = getUsdcIssuer("testnet");

async function reserve(ref: DocumentReference) {
  const seed = randomBytes(32);
  try {
    const publicKey = Keypair.fromRawEd25519Seed(seed).publicKey();
    const protectedSeed = await protectSeed(ref.id, publicKey, seed);
    // Only the winning record can ever be funded. Do not publish receiver yet.
    await ref.create({ publicKey, ...protectedSeed });
  } catch (error) {
    if ((error as {code?: number})?.code !== 6) throw error; // Firestore ALREADY_EXISTS
  } finally {
    seed.fill(0);
  }
}

export async function provision(ref: DocumentReference) {
  let snapshot = await ref.get();
  if (!snapshot.exists) {
    await reserve(ref);
    snapshot = await ref.get();
  }
  const row = snapshot.data();
  if (!row || !snapshot.updateTime) throw new Error("Missing wallet");
  if (row.format === undefined && row.receiver && row.tokenHash) {
    return { receiver: row.receiver, managed: false };
  }
  const { publicKey, ciphertext, format } = row;
  if (typeof format !== "string" || typeof publicKey !== "string" || !StrKey.isValidEd25519PublicKey(publicKey)
      || typeof ciphertext !== "string" || (row.receiver && row.receiver !== publicKey)) {
    throw new Error("Invalid wallet record");
  }
  const migrate = format !== targetFormat(format);
  const active = row.receiver && await ready(publicKey, issuer);
  if (active && !migrate) return { receiver: publicKey, managed: true };

  // Conditional writes serialize retries without holding a transaction across network calls.
  if (row.retryAfter > Date.now()) throw new Error("Activation pending");
  const lease = await ref.update({ retryAfter: Date.now() + 60000 }, { lastUpdateTime: snapshot.updateTime });
  const seed = await openSeed(ref.id, publicKey, { format, ciphertext });
  let replacement;

  try {
    if (seed.length !== 32) throw new Error("Invalid seed");
    const pair = Keypair.fromRawEd25519Seed(seed);
    if (pair.publicKey() !== publicKey) throw new Error("Wallet mismatch");
    if (migrate) {
      // Verify the new provider can recover the exact same seed before swapping.
      replacement = await protectSeed(ref.id, publicKey, seed);
      const check = await openSeed(ref.id, publicKey, replacement);
      try {
        if (!timingSafeEqual(seed, check)) throw new Error("Wallet migration failed");
      } finally {
        check.fill(0);
      }
    }
    if (!active) await activate(pair, issuer);
  } finally {
    seed.fill(0);
  }
  await ref.update({ ...replacement, receiver: publicKey, retryAfter: 0 }, { lastUpdateTime: lease.writeTime });
  return { receiver: publicKey, managed: true };
}
