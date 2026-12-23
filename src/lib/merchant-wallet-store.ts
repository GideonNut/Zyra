import { getFirestoreInstance } from "./firestore";
import type { AutomaticWallet } from "./admin-payment-status";
import { getStellarNetwork, isStellarPublicKey } from "./stellar";
import { companyOwner } from "./company-ownership";
import { validOwner } from "./company-claim";

function walletRef(owner: string, slug: string) {
  return getFirestoreInstance().collection("stellarTestnetMerchantWallets").doc(owner + ":" + slug);
}

export async function authorizedWallet(owner: string, slug: string) {
  if (getStellarNetwork() !== "testnet" || !validOwner(owner) || typeof slug !== "string") return;
  if (slug && await companyOwner(slug) !== owner) return;
  return walletRef(owner, slug);
}

// Read only the published receiver. A reserved publicKey is not ready for payments.
async function companyWallet(owner: string, slug: string) {
  const snapshot = await walletRef(owner, slug).get();
  return { exists: snapshot.exists, receiver: snapshot.data()?.receiver as string | undefined };
}

export async function adminCompanyWallet(slug: string): Promise<{
  ownerVerified: boolean;
  automatic: AutomaticWallet;
}> {
  let ownerVerified = false;
  try {
    const owner = await companyOwner(slug);
    ownerVerified = Boolean(owner);
    if (getStellarNetwork() !== "testnet") return { ownerVerified, automatic: "unsupported" };
    if (!owner || !slug) return { ownerVerified, automatic: "unverified" };
    const { exists, receiver } = await companyWallet(owner, slug);
    const automatic = !exists ? "missing" : isStellarPublicKey(receiver) ? "ready" : "pending";
    return { ownerVerified, automatic };
  } catch {
    console.warn("Admin wallet status lookup failed");
    return { ownerVerified, automatic: "unknown" };
  }
}

export async function companyTestnetReceiver(slug: string) {
  if (getStellarNetwork() !== "testnet") return;
  const owner = await companyOwner(slug);
  if (owner) return (await companyWallet(owner, slug)).receiver;
}
