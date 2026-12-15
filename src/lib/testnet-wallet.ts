import { Account, Asset, BASE_FEE, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk/base";

export type WalletBackup = {
  receiver: string;
  encrypted: string;
  nonce: string;
};

export async function bindingMessage(owner: string, scope: string, backup: WalletBackup, token: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const hex = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
  return [
    "Link my Zyra Stellar Testnet receiving wallet. No funds will move.",
    "Merchant: " + owner, "Dashboard: " + scope, "Receiver: " + backup.receiver,
    "Encrypted backup: " + backup.encrypted, "Nonce: " + backup.nonce, "Backup lookup: " + hex,
  ].join("\n");
}

// Only the merchant's browser uses this signature. Never send it with the binding.
export function unlockMessage(owner: string, scope: string, receiver: string) {
  return [
    "Unlock my private Zyra Stellar Testnet backup. Only sign in Zyra. Never share this signature.",
    "Merchant: " + owner, "Dashboard: " + scope, "Receiver: " + receiver,
  ].join("\n");
}

async function wrappingKey(signature: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(signature.toLowerCase()));
  return crypto.subtle.importKey("raw", hash, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(pair: Keypair, signature: string): Promise<WalletBackup> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await wrappingKey(signature),
    new Uint8Array(pair.rawSecretKey()));
  return {
    receiver: pair.publicKey(),
    encrypted: btoa(String.fromCharCode(...new Uint8Array(data))),
    nonce: btoa(String.fromCharCode(...iv)),
  };
}

export async function unseal(backup: WalletBackup, signature: string) {
  const decode = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(backup.nonce) },
    await wrappingKey(signature), decode(backup.encrypted));
  const pair = Keypair.fromRawEd25519Seed(new Uint8Array(raw));
  if (pair.publicKey() !== backup.receiver) throw new Error("Receiver mismatch");
  return pair;
}

type Balance = {
  asset_code?: string; asset_issuer?: string; is_authorized?: boolean;
  balance: string;
};
type State = { sequence: string; balances: Balance[] };
const horizon = "https://horizon-testnet.stellar.org";

async function read(address: string): Promise<State | null> {
  const res = await fetch(horizon + "/accounts/" + address, { cache: "no-store", signal: AbortSignal.timeout(12000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Account lookup failed");
  return res.json();
}

function line(state: State, issuer: string) {
  return state.balances.find(b => b.asset_code === "USDC" && b.asset_issuer === issuer);
}

export async function ready(address: string, issuer: string) {
  const state = await read(address);
  return !!state && line(state, issuer)?.is_authorized === true;
}

export async function activate(pair: Keypair, issuer: string) {
  const address = pair.publicKey();
  let account = await read(address);
  if (!account) {
    await fetch("https://friendbot.stellar.org/?addr=" + address, { cache: "no-store", signal: AbortSignal.timeout(30000) });
    // Another tab or an earlier timed-out request may already have funded it.
    account = await read(address);
    if (!account) throw new Error("Testnet funding unavailable");
  }
  if (!line(account, issuer)) {
    const tx = new TransactionBuilder(new Account(address, account.sequence), {
      fee: BASE_FEE, networkPassphrase: Networks.TESTNET,
    }).addOperation(Operation.changeTrust({ asset: new Asset("USDC", issuer) })).setTimeout(120).build();
    tx.sign(pair);
    await fetch(horizon + "/transactions", {
      method: "POST", body: new URLSearchParams({ tx: tx.toXDR() }), signal: AbortSignal.timeout(30000),
    });
  }
  if (!(await ready(address, issuer))) throw new Error("USDC trustline unavailable");
}

// Domain separation keeps this lookup token independent of the AES key.
export async function lookupToken(signature: string) {
  const data = new TextEncoder().encode("zyra-backup-read-v1:" + signature.toLowerCase());
  const digest = await crypto.subtle.digest("SHA-256", data);
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}
