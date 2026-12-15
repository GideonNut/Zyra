"use client";

import { useEffect, useState } from "react";
import type { Account } from "thirdweb/wallets";
import { explorerAccountUrl, getStellarNetwork, getUsdcIssuer } from "@/lib/stellar";
import { ownerInvitationsEnabled } from "@/lib/company-claim";
import type { WalletBackup } from "@/lib/testnet-wallet";

type Status = "checking" | "signing" | "funding" | "ready" | "error" | "owner" | "unstable";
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
  progress("signing");
  const { Keypair } = await import("@stellar/stellar-sdk/base");
  const pair = receiver ? await recover(account, slug, receiver) : Keypair.random();
  if (!receiver) {
    const { signature: secret, token, scope } = await unlock(account, slug, pair.publicKey());
    // Some wallets randomize signatures. Never enroll an unrecoverable backup.
    const confirmation = await unlock(account, slug, pair.publicKey());
    if (confirmation.token !== token) throw new Error("unstable");
    const backup = await seal(pair, secret);
    const message = await bindingMessage(owner, scope, backup, token);
    const signature = await account.signMessage({ message });
    const proof = btoa(String.fromCharCode(...pair.sign(new TextEncoder().encode(message))));
    // Reserve once before funding, so interrupted setup resumes with the same key.
    await request(owner, slug, "register", { backup, signature, proof, token });
  }
  progress("funding");
  await activate(pair, issuer);
  return pair.publicKey();
}

// Share one operation across React strict-mode remounts.
type Listener = (status: Status, address?: string) => void;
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
        notify(status);
      }).then(address => notify("ready", address), error => {
        if (error?.message === "owner") notify("owner");
        else if (error?.message === "unstable") notify("unstable");
        else notify("error");
      }).finally(() => pending.delete(key));
    }
    listeners.add(update);
    return () => { listeners.delete(update); };
  }, [key, account, slug, attempt]);

  const state = key && wallet?.key === key ? wallet : undefined;
  return { address: configured || state?.address, status: state?.status, retry: () => setAttempt(a => a + 1) };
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
    {status === "checking" && "Checking Stellar Testnet wallet…"}
    {status === "signing" && "Sign the same message twice to check recovery, then approve the wallet link. No funds will move."}
    {status === "funding" && "Activating Stellar Testnet and enabling USDC…"}
    {status === "unstable" && "This wallet produces different signatures. Use a wallet with repeatable signatures for Stellar Testnet."}
    {status === "owner" && (ownerInvitationsEnabled
      ? "Use the verified company wallet or ask your admin for an owner invitation."
      : "Use the verified company wallet or ask your admin to configure a Stellar receiver in Payments.")}
    {status === "error" && <>Stellar Testnet setup incomplete. Check your wallet connection. <button type="button" className="underline" onClick={wallet.retry}>Retry setup</button></>}
    {address && status === "ready" && <>
      <a className="underline" href={explorerAccountUrl(address)} target="_blank" rel="noopener noreferrer">Stellar Testnet · {address.slice(0, 5)}…{address.slice(-5)}</a>
      {" · USDC enabled · "}
      <button className="underline" type="button" disabled={busy} onClick={download}>Back up secret key</button>
      {failed && " Backup failed. Use the original signing wallet."}
    </>}
  </div>;
}
