import { getApp } from "firebase-admin/app";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// The original Cloud KMS identifier is also part of its authenticated data.
const kmsFormat = "zyra-stellar-testnet-v1";
const aesPrefix = "zyra-stellar-testnet-aes256gcm-v1:";
export type ProtectedSeed = { format: string; ciphertext: string };

function requireTestnet() {
  if (process.env.NEXT_PUBLIC_STELLAR_NETWORK !== "testnet") throw new Error("Testnet required");
}

function localKey(value: string | undefined) {
  if (!value || !/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new Error("Missing wallet key");
  const key = Buffer.from(value, "base64");
  if (key.toString("base64") !== value || key.length !== 32 || key.every(b => b === key[0])) {
    throw new Error("Invalid wallet key");
  }
  const format = aesPrefix + createHash("sha256").update(key).digest("hex").slice(0, 32);
  return { key, format };
}

function keyName() {
  const name = process.env.STELLAR_TESTNET_KMS_KEY;
  if (process.env.NEXT_PUBLIC_STELLAR_NETWORK !== "testnet" || !name ||
      !/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/keyRings\/[\w-]+\/cryptoKeys\/[\w-]+$/.test(name)) {
    throw new Error("Testnet custody unavailable");
  }
  return name;
}

// Only the deployment selects the key. A database row cannot redirect a bearer token.
async function kms(action: "encrypt" | "decrypt", scope: string, address: string, value: string) {
  const name = keyName();
  const credential = getApp().options.credential;
  if (!credential) throw new Error("Missing server credential");
  const { access_token } = await credential.getAccessToken();
  const aad = Buffer.from(JSON.stringify([kmsFormat, scope, address])).toString("base64");
  const response = await fetch("https://cloudkms.googleapis.com/v1/" + name + ":" + action, {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    headers: { Authorization: "Bearer " + access_token, "Content-Type": "application/json" },
    body: JSON.stringify({ additionalAuthenticatedData: aad,
      [action === "encrypt" ? "plaintext" : "ciphertext"]: value }),
  });
  if (!response.ok) throw new Error("Key service unavailable");
  const data = await response.json();
  const result = action === "encrypt" ? data.ciphertext : data.plaintext;
  if (typeof result !== "string" || !result || result === value) throw new Error("Invalid KMS result");
  return result;
}

// Never downgrade existing KMS wallets when a deployment loses its settings.
export function targetFormat(current?: string) {
  requireTestnet();
  if (current === kmsFormat || process.env.STELLAR_TESTNET_KMS_KEY !== undefined) {
    keyName();
    return kmsFormat;
  }
  const { key, format } = localKey(process.env.STELLAR_TESTNET_WALLET_KEY);
  key.fill(0);
  return format;
}

export async function protectSeed(scope: string, address: string, seed: Buffer): Promise<ProtectedSeed> {
  const format = targetFormat();
  if (format === kmsFormat) {
    return { format, ciphertext: await kms("encrypt", scope, address, seed.toString("base64")) };
  }
  const { key } = localKey(process.env.STELLAR_TESTNET_WALLET_KEY);
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(JSON.stringify([format, scope, address])));
    const packed = Buffer.concat([iv, cipher.update(seed), cipher.final(), cipher.getAuthTag()]);
    return { format, ciphertext: packed.toString("base64") };
  } finally {
    key.fill(0);
  }
}

export async function openSeed(scope: string, address: string, { format, ciphertext }: ProtectedSeed) {
  requireTestnet();
  if (format === kmsFormat) return Buffer.from(await kms("decrypt", scope, address, ciphertext), "base64");
  if (!/^zyra-stellar-testnet-aes256gcm-v1:[0-9a-f]{32}$/.test(format) ||
      !/^[A-Za-z0-9+/]{80}$/.test(ciphertext)) throw new Error("Unexpected wallet format");
  const packed = Buffer.from(ciphertext, "base64");
  for (const value of [process.env.STELLAR_TESTNET_WALLET_KEY, process.env.STELLAR_TESTNET_PREVIOUS_WALLET_KEY]) {
    if (!value) continue;
    const candidate = localKey(value);
    try {
      if (candidate.format !== format) continue;
      const decipher = createDecipheriv("aes-256-gcm", candidate.key, packed.subarray(0, 12), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(JSON.stringify([format, scope, address])));
      decipher.setAuthTag(packed.subarray(44));
      const seed = decipher.update(packed.subarray(12, 44));
      try {
        decipher.final();
        return seed;
      } catch (error) {
        seed.fill(0);
        throw error;
      }
    } finally {
      candidate.key.fill(0);
    }
  }
  throw new Error("Wallet key unavailable");
}
