import { validOwner } from "../company-claim";
import { companyOwner } from "../company-ownership";
import { getFirestoreInstance } from "../firestore";
import { getStellarNetwork } from "../stellar";
import { mode, verification } from "./kyc";
import { sessionOwner } from "./session";

type Rail = "stellar" | "thirdweb" | "paystack";
async function approved(owner: string, rail: Rail) {
  if (mode() === "sandbox" && !(rail === "stellar" && getStellarNetwork() === "testnet") &&
      !(rail === "paystack" && process.env.PAYSTACK_SECRET_KEY?.startsWith("sk_test_"))) return false;
  return verification(owner).then(result => result.state === "approved").catch(() => false);
}

export function blocked() {
  return Response.json({ error: "A verified merchant account is required for this payment. Check your KYC status." }, { status: 403 });
}

export async function paymentOwner(request: Request, slug: unknown, rail: Rail, address: unknown) {
  const owner = await sessionOwner(request, slug);
  if (owner && owner === address && await approved(owner, rail)) return owner;
}

export async function personalReceiver(owner: string) {
  if (getStellarNetwork() !== "testnet") return;
  return (await getFirestoreInstance().collection("stellarTestnetMerchantWallets").doc(owner + ":").get()).get("receiver");
}

type Link = { stellarNetwork?: string; merchantOwner?: string; receiver: string; companySlug?: string | null; status: string };
export async function checkoutAllowed(link: Link, rail: "thirdweb" | "stellar") {
  if (link.status === "paid") return true;
  if (link.stellarNetwork && link.stellarNetwork !== getStellarNetwork()) return false;
  const company = link.companySlug ? await companyOwner(link.companySlug) : undefined;
  const owner = link.merchantOwner || company || (rail === "thirdweb" ? link.receiver.toLowerCase() : "");
  if (!validOwner(owner) || (link.companySlug && owner !== company)) return false;
  if (rail === "thirdweb" && link.receiver.toLowerCase() !== owner) return false;
  return approved(owner, rail);
}
