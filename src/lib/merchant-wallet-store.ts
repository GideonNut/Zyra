import { getFirestoreInstance } from "./firestore";
import { getStellarNetwork } from "./stellar";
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

export async function companyTestnetReceiver(slug: string) {
  if (getStellarNetwork() !== "testnet") return;
  const owner = await companyOwner(slug);
  if (owner) return (await walletRef(owner, slug).get()).data()?.receiver as string | undefined;
}
