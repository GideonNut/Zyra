import { randomUUID } from "node:crypto";
import { notFound, redirect } from "next/navigation";
import { CctpCheckout } from "@/components/cctp-checkout";
import { getStellarNetwork } from "@/lib/stellar";

export default async function TestCheckout({ searchParams }: { searchParams: Promise<{ invoice?: string }> }) {
  const receiver = process.env.CCTP_TESTNET_RECEIVER;
  if (getStellarNetwork() !== "testnet" || !receiver || process.env.CCTP_ENABLED !== "true") notFound();
  const { invoice } = await searchParams;
  if (!invoice || !/^[a-f0-9-]{36}$/.test(invoice)) redirect("/cctp?invoice=" + randomUUID());
  return (
    <main className="mx-auto max-w-md space-y-6 px-4 py-10">
      <div className="flex items-center justify-between">
        <span className="text-2xl font-bold tracking-tight">Zyra</span>
        <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900">Testnet only</span>
      </div>
      <div>
        <p className="text-sm text-muted-foreground">Test invoice · {invoice.slice(0, 8)}</p>
        <h1 className="mt-2 text-4xl font-bold tracking-tight">1.00 USDC</h1>
      </div>
      <CctpCheckout id={"demo_" + invoice} amount="10000000" receiver={receiver} />
      <p className="text-sm text-muted-foreground">Use Base Sepolia test USDC and test ETH. Circle CCTP delivers test USDC to Zyra’s Stellar test account.</p>
    </main>
  );
}
