"use client";

import { useEffect, useState } from "react";
import type { Account } from "thirdweb/wallets";
import { explorerAccountUrl, getStellarNetwork, getUsdcIssuer } from "@/lib/stellar";
import type { WalletBackup } from "@/lib/testnet-wallet";

type Status = "checking" | "signing" | "confirming" | "linking" | "recovering" | "activationFailed" | "paused" | "funding" | "ready" | "error" | "owner" | "unstable";
type Wallet = { key: string; status: Status; address?: string };

async function request(owner: string, slug: string, action: string, fields = {}) {
  const response = await fetch("/api/merchant-wallet", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ owner, slug, action, ...fields }),
  });
  if (!response.ok) throw new Error(action === "lookup" && response.status === 403 ? "owner" : "setup");
  return response.json();
}

async function unlock(account: Account, slug: string, address: string) {
  const { unlockMessage, lookupToken } = await import("@/lib/testnet-wallet");
  const owner = account.address.toLowerCase();
  const scope = slug ? "company:" + slug : "personal";
  const signature = await account.signMessage({ message: unlockMessage(owner, scope, address) });
  return { signature, token: await lookupToken(signature), owner, scope };
}

async function recover(account: Account, slug: string, address: string) {
  const { unseal } = await import("@/lib/testnet-wallet");
  const { owner, signature, token } = await unlock(account, slug, address);
  const backup: WalletBackup = await request(owner, slug, "recover", { token });
  if (backup.receiver !== address) throw new Error("Receiver changed");
  return unseal(backup, signature);
}

async function provision(account: Account, slug: string, progress: (s: Status) => void) {
  const owner = account.address.toLowerCase();
  const { receiver } = await request(owner, slug, "lookup");
  const { activate, ready, bindingMessage, seal } = await import("@/lib/testnet-wallet");
  const issuer = getUsdcIssuer("testnet");
  if (receiver && await ready(receiver, issuer)) return receiver as string;
  progress(receiver ? "recovering" : "signing");
  const { Keypair } = await import("@stellar/stellar-sdk/base");
  const pair = receiver ? await recover(account, slug, receiver) : Keypair.random();
  if (!receiver) {
    const { signature: secret, token, scope } = await unlock(account, slug, pair.publicKey());
    // Some wallets randomize signatures. Never enroll an unrecoverable backup.
    progress("confirming");
    const confirmation = await unlock(account, slug, pair.publicKey());
    if (confirmation.token !== token) throw new Error("unstable");
    const backup = await seal(pair, secret);
    const message = await bindingMessage(owner, scope, backup, token);
    progress("linking");
    const signature = await account.signMessage({ message });
    const proof = btoa(String.fromCharCode(...pair.sign(new TextEncoder().encode(message))));
    // Reserve once before funding, so interrupted setup resumes with the same key.
    await request(owner, slug, "register", { backup, signature, proof, token });
  }
  progress("funding");
  try {
    await activate(pair, issuer);
  } catch {
    throw new Error("activationFailed");
  }
  return pair.publicKey();
}

// Share one operation across React strict-mode remounts.
type Listener = (status: Status, address?: string) => void;
// Remember interrupted requests for this tab only. Never persist signatures or keys.
const interrupted = new Set<string>();
const pending = new Map<string, Set<Listener>>();

export function useMerchantWallet(account: Account | undefined, slug = "", configured?: string) {
  const [wallet, setWallet] = useState<Wallet>();
  const [attempt, setAttempt] = useState(0);
  const key = account && !configured && getStellarNetwork() === "testnet"
    ? account.address.toLowerCase() + ":" + slug : "";
  useEffect(() => {
    if (!key || !account) return;
    const update: Listener = (status, address) => setWallet({ key, status, address });
    update("checking");
    let listeners = pending.get(key);
    if (!listeners) {
      const subscribers = new Set<Listener>();
      listeners = subscribers;
      pending.set(key, subscribers);
      const notify: Listener = (status, address) => {
        for (const callback of subscribers) callback(status, address);
      };
      void provision(account, slug, status => {
        if (!subscribers.size) throw new Error("Dashboard changed");
        if (status === "signing" || status === "recovering") {
          if (interrupted.has(key)) throw new Error("paused");
          interrupted.add(key);
        }
        notify(status);
      }).then(address => {
        interrupted.delete(key);
        notify("ready", address);
      }, error => {
        if (error?.message === "owner") notify("owner");
        else if (error?.message === "unstable") notify("unstable");
        else if (error?.message === "activationFailed") notify("activationFailed");
        else if (error?.message === "paused" || error?.code === 4001) notify("paused");
        else notify("error");
      }).finally(() => pending.delete(key));
    }
    listeners.add(update);
    return () => { listeners.delete(update); };
  }, [key, account, slug, attempt]);

  const state = key && wallet?.key === key ? wallet : undefined;
  return { address: configured || state?.address, status: state?.status, retry: () => { interrupted.delete(key); setAttempt(a => a + 1); } };
}

export function WalletSetup({ wallet }: { wallet: ReturnType<typeof useMerchantWallet> }) {
  const { status } = wallet;
  if (!status || status === "ready" || status === "checking") return null;
  const labels = {
    signing: "Approve message 1 of 3 to secure your payment account. No funds will move.",
    confirming: "Approve message 2 of 3 to confirm you can recover your account.",
    linking: "Approve message 3 of 3 to link your payment account.",
    recovering: "Approve the recovery message to resume payment setup.",
    funding: "Activating your payment account…",
    activationFailed: "Your account is linked. Activation is still incomplete.",
    paused: "Payment setup paused. You can still create invoices.",
    error: "Payment setup could not finish. Reopen your wallet and try again.",
    unstable: "Your wallet could not confirm account recovery. Contact support.",
    owner: "Sign in as the business owner to finish payment setup.",
  };
  return <p role="status" className="text-sm text-muted-foreground">{labels[status]}{" "}
    {["paused", "activationFailed", "error"].includes(status) &&
      <button type="button" onClick={wallet.retry} className="font-medium underline">Resume setup</button>}
  </p>;
}

export function MerchantWalletNotice({ wallet, account, slug = "" }: {
  wallet: ReturnType<typeof useMerchantWallet>; account: Account; slug?: string;
}) {
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const { address, status } = wallet;
  if (!status) return null;
  async function download() {
    if (!address || !window.confirm("Save your secret Stellar Testnet key to a secure location. Anyone with this file can control this test wallet. Never share it.")) return;
    setBusy(true);
    setFailed(false);
    try {
      const pair = await recover(account, slug, address);
      const url = URL.createObjectURL(new Blob([pair.secret()], { type: "text/plain" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "stellar-testnet-" + address + ".txt";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <div className="mt-2 text-sm text-muted-foreground" role="status">
    {status === "checking" ? "Loading payment details…" : <WalletSetup wallet={wallet} />}
    {address && status === "ready" && <>
      <a className="underline" href={explorerAccountUrl(address)} target="_blank" rel="noopener noreferrer">Stellar Testnet · {address.slice(0, 5)}…{address.slice(-5)}</a>
      {" · USDC enabled · "}
      <button className="underline" type="button" disabled={busy} onClick={download}>Back up secret key</button>
      {failed && " Backup failed. Use the original signing wallet."}
    </>}
  </div>;
}
