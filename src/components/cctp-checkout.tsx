"use client";
import { Check as StepCheck } from "@/design-system/icons";

import { checkGas, currentStep, steps } from "@/lib/cctp/checkout";
import { missingSessionChain } from "@/lib/cctp/wallet-error";
import { InvoiceProof } from "@/components/invoice-proof";

import { useEffect, useRef, useState } from "react";
import { estimateGasCost, eth_getBalance, getRpcClient, getContract, prepareTransaction, sendAndConfirmTransaction, sendTransaction } from "thirdweb";
import { base, baseSepolia } from "thirdweb/chains";
import { allowance, approve, balanceOf } from "thirdweb/extensions/erc20";
import { ConnectButton, useActiveAccount, useActiveWallet, useDisconnect } from "thirdweb/react";
import { inAppWallet, createWallet } from "thirdweb/wallets";
import { ArrowRight, CheckCircle2 } from "@/design-system/icons";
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
type Status = { state: keyof typeof stages; hash?: string; mint?: string; submitted?: boolean; checkUntil?: number };
type Result = Status | { state: "reserved"; attempt: string; data: string } | { state: "open" | "reverted" | "expired" } |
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
  const [expiredPrompt, setExpiredPrompt] = useState<number>();
  const checkUntil = payment?.checkUntil;
  useEffect(() => {
    if (!checkUntil) return;
    const timer = setTimeout(() => setExpiredPrompt(checkUntil), Math.max(0, checkUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [checkUntil]);
  const [approvedBy, setApprovedBy] = useState<string>();
  const [needsGas, setNeedsGas] = useState(false);
  const [retry, setRetry] = useState<"expired" | "reverted">();
  const [checkedWallet, setCheckedWallet] = useState(false);
  const paying = useRef(false);
  const step = currentStep(payment?.state, !!account && approvedBy === account.address);
  const [error, setError] = useState("");
  const key = `cctp:${chain.id}:${id}`;
  const display = amount.padStart(8, "0").replace(/(\d{7})$/, ".$1").replace(/0+$/, "").replace(/\.$/, "");

  const [previousAddress, setPreviousAddress] = useState(account?.address);
  if (previousAddress !== account?.address) {
    setPreviousAddress(account?.address);
    setNeedsGas(false);
    setCheckedWallet(false);
    setApprovedBy(undefined);
  }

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
        if (result.state === "expired" || result.state === "reverted") {
          reservation.current = undefined;
          setRetry(result.state);
          setCheckedWallet(false);
          try { localStorage.removeItem(key); } catch {}
          setPayment(undefined);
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
    if (!account || !wallet || progress || payment || paying.current || (retry === "expired" && !checkedWallet)) return;
    paying.current = true;
    setNeedsGas(false);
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
      const rpc = getRpcClient({ client, chain });
      const assertWallet = () => {
        if (wallet.getAccount()?.address.toLowerCase() !== account.address.toLowerCase() ||
            wallet.getChain()?.id !== chain.id) throw new Error("Wallet or network changed. Reconnect before paying.");
      };
      const checkFee = async (estimate: () => Promise<{ wei: bigint }>) => {
        setProgress("Checking ETH for gas…");
        const enough = await checkGas(() => eth_getBalance(rpc, { address: account.address }), estimate)
          .catch(() => { throw new Error("Could not estimate the network fee. Check the network and try again before signing."); });
        if (!enough) {
          setNeedsGas(true);
          throw new Error(live ? "Add ETH on Base to cover the network fee." :
            "Add Base Sepolia test ETH to this wallet for gas. You do not need real ETH.");
        }
        assertWallet();
      };
      if (approved < amountWei) {
        setApprovedBy(undefined);
        const approval = approve({ contract, spender: plan.messenger, amountWei });
        await checkFee(() => estimateGasCost({ transaction: approval, from: account.address }));
        setProgress("Approve USDC in your wallet…");
        await sendAndConfirmTransaction({ account, transaction: approval });
        if (await allowance({ contract, owner: account.address, spender: plan.messenger }) < amountWei) {
          throw new Error("USDC approval is not confirmed yet. Check your wallet before trying again.");
        }
      }
      setApprovedBy(account.address);
      const transaction = prepareTransaction({ chain, client, to: plan.messenger, data: plan.data });
      // Approval consumes gas and changes whether the burn can be simulated.
      await checkFee(() => estimateGasCost({ transaction, from: account.address }));
      setProgress("Preparing Base burn…");
      const current = await request(id, "intent", undefined, undefined, account.address);
      if (current.state === "confirming" || "hash" in current) return setPayment(current);
      if (current.state !== "reserved") throw new Error("Quote changed. Refresh this page.");
      reservation.current = current.attempt;
      setRetry(undefined);
      setProgress("Confirm USDC burn in your wallet…");
      let prompted = false;
      try {
        if (current.data !== plan.data) throw new Error("Quote changed. Refresh this page.");
        assertWallet();
        prompted = true;
        const { transactionHash: hash } = await sendTransaction({ account, transaction });
        // Start a keepalive request synchronously before waiting for React or the receipt.
        void request(id, "submit", hash, current.attempt).catch(() => {});
        setPayment({ hash, state: "confirming" });
        try { localStorage.setItem(key, hash); } catch {
          // The server can also recover the hash from Base logs.
        }
      } catch (error) {
        const code = (error as { code?: number })?.code;
        if (!prompted || code === 4001 || (error as { cause?: { code?: number } })?.cause?.code === 4001) {
          const cancelled = await request(id, "cancel", undefined, current.attempt).catch(() => null);
          if (cancelled?.state !== "open") {
            setPayment({ state: "confirming" });
            return;
          }
          reservation.current = undefined;
          if (!prompted) throw error;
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
      paying.current = false;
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
      <p className="break-all text-xs text-muted-foreground">Recipient <span>{receiver}</span></p>
      {payment?.state !== "review" && (
        <ol className="grid grid-cols-2 gap-2 text-xs" aria-label="Payment progress">
          {steps.map((label, i) => (
            <li key={label} aria-current={step === i ? "step" : undefined}
              className={step > i ? "text-emerald-600" : step === i ? "font-semibold" : "text-muted-foreground"}>
              {step > i ? <StepCheck size={16} className="inline" aria-label="Completed" /> : i + 1 + "."} {label}
            </li>
          ))}
        </ol>
      )}
      {payment ? (
        <div aria-live="polite" className="space-y-3">
          {payment.state === "settled" && <CheckCircle2 className="text-emerald-600" />}
          <p className="font-semibold">{stages[payment.state]}</p>
          {payment.state === "confirming" && <p className="text-sm">
            {payment.hash || payment.submitted
              ? "Checking the burn transaction. Do not send another payment."
              : "No burn confirmed yet. Keep this page open and check your wallet. Do not pay again."}
            {!payment.hash && !payment.submitted && payment.checkUntil &&
              (expiredPrompt !== payment.checkUntil
                ? " If the wallet prompt is still open at " + new Date(payment.checkUntil).toLocaleTimeString() + ", reject it and wait for the scan to finish."
                : " Reject any old wallet prompt. Waiting for the Base scan to finish.")}
          </p>}
          {payment.hash && <a className="block text-sm underline" href={`https://${live ? "" : "sepolia."}basescan.org/tx/${payment.hash}`}>View Base transfer</a>}
          {payment.mint && <a className="block text-sm underline" href={explorerTxUrl(payment.mint)}>View Stellar transaction</a>}
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">Allow about 15–20 minutes. You need {live ? "Base ETH" : "Base Sepolia test ETH"} for gas. Approval alone does not pay the invoice.</p>
          {retry === "expired" && <div className="space-y-2 text-sm">
            <p>No matching burn was found during the 30-minute scan. If your wallet shows a pending or completed burn, do not retry.</p>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={checkedWallet} onChange={event => setCheckedWallet(event.target.checked)} />
              I closed the old prompt and verified there is no pending or completed burn.
            </label>
          </div>}
          {retry === "reverted" && <p role="status" className="text-sm">The Base burn reverted. You can retry.</p>}
          <ConnectButton client={client} chain={chain} chains={[chain]} wallets={wallets} connectButton={{ label: "Connect wallet or sign in" }} />
          {wallet && wallet === blockedWallet ? (
            <div role="alert" className="space-y-2 text-sm">
              <p>This wallet connection does not include {chain.name}. Enable {chain.name} in your wallet, then disconnect and reconnect here. Use the address holding your USDC and ETH.</p>
              <Button type="button" className="w-full" onClick={() => {
                disconnect(wallet);
                setBlockedWallet(undefined);
              }}>Disconnect wallet</Button>
            </div>
          ) : account && <Button className="w-full" disabled={!!progress || (retry === "expired" && !checkedWallet)} onClick={pay}>{progress || `${retry ? "Retry" : "Pay"} ${display} ${live ? "" : "test "}USDC`}</Button>}
        </>
      )}
      {id.startsWith("demo_") && payment?.state === "settled" && <InvoiceProof reference={id} paid />}
      {needsGas && !live && <a className="block text-sm underline" href="https://docs.base.org/base-chain/tools/network-faucets" target="_blank" rel="noopener noreferrer">Get free Base Sepolia ETH</a>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
