// Keep amounts in wei. The fee estimate includes the L1 data fee on Base.
export async function checkGas(
  balance: () => Promise<bigint>,
  estimate: () => Promise<{ wei: bigint }>,
) {
  const available = await balance();
  if (available === BigInt(0)) return false;
  const cost = await estimate();
  return available >= cost.wei;
}

export const steps = ["Approve USDC", "Burn on Base", "Circle attestation", "Mint on Stellar"];

export function currentStep(state: string | undefined, approved: boolean) {
  switch (state) {
    case "confirming": return 1;
    case "attesting": return 2;
    case "minting": return 3;
    case "settled": return 4;
    default: return approved ? 1 : 0;
  }
}
