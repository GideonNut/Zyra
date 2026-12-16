import { validOwner } from "../company-claim";
import { companyOwner } from "../company-ownership";
import { getFirestoreInstance } from "../firestore";
import { getStellarNetwork } from "../stellar";
import { mode, verification } from "./kyc";
import { sessionOwner } from "./session";

type Rail = "stellar" | "thirdweb" | "paystack";
export async function approved(owner: string, rail: Rail) {
  if (mode() === "sandbox" && !(rail === "stellar" && getStellarNetwork() === "testnet") &&
      !(rail === "paystack" && process.env.PAYSTACK_SECRET_KEY?.startsWith("sk_test_"))) return false;
  return verification(owner).then(result => result.state === "approved").catch(() => false);
}

export function blocked() {
  return Response.json({ error: "Sign in as the business owner to create this invoice." }, { status: 403 });
}

export async function invoiceOwner(request: Request, slug: unknown, address: unknown) {
  const owner = await sessionOwner(request, slug);
  return owner && owner === address ? owner : undefined;
}

export async function paymentOwner(request: Request, slug: unknown, rail: Rail, address: unknown) {
  const owner = await invoiceOwner(request, slug, address);
  if (owner && await approved(owner, rail)) return owner;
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

export function paused(amount: string, currency: string, decimals: number) {
  return Response.json({ paused: true, amount, currency, decimals }, {
    status: 403, headers: { "Cache-Control": "private, no-store" },
  });
}
