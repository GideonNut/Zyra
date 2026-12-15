"use client";

import { missingSessionChain } from "@/lib/cctp/wallet-error";
import { InvoiceProof } from "@/components/invoice-proof";

import { useEffect, useRef, useState } from "react";
import { getContract, prepareTransaction, sendAndConfirmTransaction, sendTransaction } from "thirdweb";
import { base, baseSepolia } from "thirdweb/chains";
import { allowance, approve, balanceOf } from "thirdweb/extensions/erc20";
import { ConnectButton, useActiveAccount, useActiveWallet, useDisconnect } from "thirdweb/react";
import { inAppWallet, createWallet } from "thirdweb/wallets";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { client } from "@/lib/constants";
import { getStellarNetwork, explorerTxUrl } from "@/lib/stellar";
import type { burnPlan } from "@/lib/cctp/burn";
import { Button } from "./ui/button";

const live = getStellarNetwork() === "public";
const chain = live ? base : baseSepolia;
const wallets = [inAppWallet({ auth: { options: ["email"] } }), createWallet("io.metamask"), createWallet("com.coinbase.wallet")];
const stages = {
  confirming: "Waiting for Base confirmation",
  attesting: "Waiting for Circle’s attestation",
  minting: "Delivering USDC on Stellar",
  settled: "USDC received on Stellar",
  review: "Transfer needs review. Keep your transaction reference.",
};
type Status = { state: keyof typeof stages; hash?: string; mint?: string };
type Result = Status | { state: "reserved"; attempt: string; data: string } | { state: "open" | "reverted" } |
  ({ state: "ready"; receiver: string } & Awaited<ReturnType<typeof burnPlan>>);

async function request(id: string, action: string, hash?: string, attempt?: string, payer?: string): Promise<Result> {
  const response = await fetch("/api/cctp", {
    method: "POST", headers: { "Content-Type": "application/json" },
    keepalive: action === "submit" || action === "cancel",
    body: JSON.stringify({ id, action, hash, attempt, payer }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

type Props = {
  id: string;
  receiver: string;
  amount: string;
  onPending?: (pending: boolean) => void;
};

export function CctpCheckout({ id, receiver, amount, onPending }: Props) {
  const account = useActiveAccount();
  const wallet = useActiveWallet();
  const { disconnect } = useDisconnect();
  const [blockedWallet, setBlockedWallet] = useState<typeof wallet>();
  const reservation = useRef<string | undefined>(undefined);
  const [progress, setProgress] = useState("Checking invoice…");
  const [payment, setPayment] = useState<Status>();
  const [error, setError] = useState("");
  const key = `cctp:${chain.id}:${id}`;
  const display = amount.padStart(8, "0").replace(/(\d{7})$/, ".$1").replace(/0+$/, "").replace(/\.$/, "");

  useEffect(() => {
    onPending?.(Boolean(payment || progress));
  }, [payment, progress, onPending]);

  useEffect(() => {
    let done = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      if (payment?.state === "settled" || payment?.state === "review") return;
      let hash = payment?.hash;
      try {
        hash ||= localStorage.getItem(key) || undefined;
      } catch {
        // Private browsing may disable persistent storage.
      }
      try {
        const result = await request(id, hash ? "submit" : "status", hash, reservation.current);
        if (done) return;
        setProgress("");
        setError("");
        if (result.state === "open") {
          setPayment(undefined);
          return;
        }
        if (result.state === "reverted") {
          try { localStorage.removeItem(key); } catch {}
          setPayment(undefined);
          setError("Base reverted the transfer. You can try again.");
          return;
        }
        if (result.state === "confirming" || "hash" in result) {
          setPayment({ ...result, hash: result.hash || hash });
          if (result.state !== "confirming") {
            try { localStorage.removeItem(key); } catch {}
          }
        }
      } catch {
        if (done) return;
        setError("Reconnecting to Zyra. Please keep this page open.");
      }
      timer = setTimeout(refresh, 7000);
    }
    void refresh();
    return () => { done = true; clearTimeout(timer); };
  }, [id, key, payment?.hash, payment?.state]);

  async function pay() {
    if (!account || !wallet || progress || payment) return;
    setError("");
    setProgress("Checking Stellar recipient…");
    try {
      const plan = await request(id, "quote");
      if (plan.state === "confirming" || "hash" in plan) return setPayment(plan);
      if (plan.state !== "ready" || plan.receiver !== receiver || plan.chainId !== chain.id ||
          BigInt(plan.amount) * BigInt(10) !== BigInt(amount)) throw new Error("Invoice changed. Refresh this page.");
      setProgress("Checking wallet network…");
      await wallet.switchChain(chain);
      if (wallet.getAccount()?.address.toLowerCase() !== account.address.toLowerCase()) {
        throw new Error("Wallet account changed. Check the connected address before paying.");
      }
      const contract = getContract({ client, chain, address: plan.token });
      const amountWei = BigInt(plan.amount);
      const [balance, approved] = await Promise.all([
        balanceOf({ contract, address: account.address }),
        allowance({ contract, owner: account.address, spender: plan.messenger }),
      ]);
      if (balance < amountWei) throw new Error("Insufficient native USDC on " + chain.name + ".");
      if (approved < amountWei) {
        setProgress("Approve USDC in your wallet…");
        await sendAndConfirmTransaction({ account, transaction: approve({ contract, spender: plan.messenger, amountWei }) });
      }
      setProgress("Registering payment…");
      const transaction = prepareTransaction({ chain, client, to: plan.messenger, data: plan.data });
      const current = await request(id, "intent", undefined, undefined, account.address);
      if (current.state === "confirming" || "hash" in current) return setPayment(current);
      if (current.state !== "reserved" || current.data !== plan.data) throw new Error("Quote changed. Refresh this page.");
      reservation.current = current.attempt;
      setProgress("Confirm payment in your wallet…");
      try {
        const { transactionHash: hash } = await sendTransaction({ account, transaction });
        // Start a keepalive request synchronously before waiting for React or the receipt.
        void request(id, "submit", hash, current.attempt).catch(() => {});
        setPayment({ hash, state: "confirming" });
        try { localStorage.setItem(key, hash); } catch {
          // The server can also recover the hash from Base logs.
        }
      } catch (error) {
        const code = (error as { code?: number })?.code;
        if (code === 4001 || (error as { cause?: { code?: number } })?.cause?.code === 4001) {
          await request(id, "cancel", undefined, current.attempt);
          reservation.current = undefined;
          throw new Error("Payment cancelled in your wallet.");
        }
        // An unknown wallet error may occur after broadcast. Do not prompt a second burn.
        setPayment({ state: "confirming" });
      }
    } catch (err) {
      if (missingSessionChain(err, chain.id)) {
        setBlockedWallet(wallet);
        return;
      }
      setError(err instanceof Error && err.message.length < 140 ? err.message : "Check your wallet and transaction history before retrying.");
    } finally {
      setProgress("");
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border bg-card p-5 text-left shadow-sm">
      <div className="flex items-center justify-between gap-2 text-sm font-semibold">
        <span className="flex items-center gap-2"><span className="size-3 rounded-full bg-blue-600" />{chain.name}</span>
        <ArrowRight size={16} className="text-muted-foreground" />
        <span>Stellar{!live && " testnet"}</span>
      </div>
      <p className="break-all text-xs text-muted-foreground">Recipient · {receiver}</p>
      {payment ? (
        <div aria-live="polite" className="space-y-3">
          {payment.state === "settled" && <CheckCircle2 className="text-emerald-600" />}
          <p className="font-semibold">{stages[payment.state]}</p>
          {payment.state === "confirming" && <p className="text-sm">Checking Base for your payment. After broadcast, you can close checkout. If you left the wallet prompt open for 30 minutes, reject it and refresh before trying again.</p>}
          {payment.hash && <a className="block text-sm underline" href={`https://${live ? "" : "sepolia."}basescan.org/tx/${payment.hash}`}>View Base transfer</a>}
          {payment.mint && <a className="block text-sm underline" href={explorerTxUrl(payment.mint)}>View Stellar transaction</a>}
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">Standard transfer · Allow about 15–20 minutes. Your wallet shows the ETH network fee before you sign.</p>
          <ConnectButton client={client} chain={chain} chains={[chain]} wallets={wallets} connectButton={{ label: "Connect wallet or sign in" }} />
          {wallet && wallet === blockedWallet ? (
            <div role="alert" className="space-y-2 text-sm">
              <p>This wallet connection does not include {chain.name}. Enable {chain.name} in your wallet, then disconnect and reconnect here. Use the address holding your USDC and ETH.</p>
              <Button type="button" className="w-full" onClick={() => {
                disconnect(wallet);
                setBlockedWallet(undefined);
              }}>Disconnect wallet</Button>
            </div>
          ) : account && <Button className="w-full" disabled={!!progress} onClick={pay}>{progress || `Pay ${display} ${live ? "" : "test "}USDC`}</Button>}
        </>
      )}
      {id.startsWith("demo_") && payment?.state === "settled" && <InvoiceProof reference={id} paid />}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
