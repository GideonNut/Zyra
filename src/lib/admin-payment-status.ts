import { isStellarPublicKey } from "./stellar";
import { getStellarReceiver } from "./payment-methods";

export type AutomaticWallet = "ready" | "pending" | "missing" | "unverified" | "unsupported" | "unknown";

const labels: Record<AutomaticWallet, string> = {
  ready: "Configured (automatic Stellar Testnet wallet)",
  pending: "Stellar wallet setup incomplete",
  missing: "Automatic Stellar wallet not created yet",
  unverified: "Company owner not verified",
  unsupported: "No Stellar address configured",
  unknown: "Could not check wallet status",
};

export function adminCryptoStatus(payment: { receiver?: string } | undefined, automatic: AutomaticWallet) {
  const manual = getStellarReceiver(payment);
  if (manual) {
    const configured = isStellarPublicKey(manual);
    return { configured, label: configured ? "Configured (manual Stellar address)" : "Invalid Stellar address" };
  }
  return { configured: automatic === "ready", label: labels[automatic] };
}
