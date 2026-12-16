import { getBrandBySlug } from "../brand-storage";
import { getStellarReceiver } from "../payment-methods";
import { companyTestnetReceiver } from "../merchant-wallet-store";
import { getStellarNetwork, getUsdcIssuer, isStellarPublicKey } from "../stellar";
import { ready } from "../testnet-wallet";
import { personalReceiver } from "./gate";

export async function invoiceReceiver(owner: string, slug: string | null | undefined, asset: string): Promise<string> {
  const address = slug
    ? getStellarReceiver((await getBrandBySlug(slug))?.payment) || await companyTestnetReceiver(slug)
    : await personalReceiver(owner);
  if (!address || !isStellarPublicKey(address)) return "";
  if (getStellarNetwork() === "testnet" && asset === "USDC" &&
      !await ready(address, getUsdcIssuer("testnet")).catch(() => false)) return "";
  return address;
}
