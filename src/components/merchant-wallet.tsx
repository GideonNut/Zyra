"use client";

import { ConfirmAction } from "@/design-system/merchant-feedback";
import { useEffect, useState } from "react";
import type { Account } from "thirdweb/wallets";
import { explorerAccountUrl, getStellarNetwork, getUsdcIssuer } from "@/lib/stellar";
import type { WalletBackup } from "@/lib/testnet-wallet";

type Status = "checking" | "ready" | "error" | "owner" | "repair" | "recovering";
type Wallet = { key: string; status: Status; address?: string; legacy?: string };

async function request(owner: string, slug: string, action: string, fields = {}) {
  const response = await fetch("/api/merchant-wallet", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ owner, slug, action, ...fields }),
  });
  if (!response.ok) throw new Error(response.status === 403 ? "owner" : "setup");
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

async function provision(owner: string, slug: string, key: string): Promise<Wallet> {
  const { receiver, managed } = await request(owner, slug, "provision");
  if (managed === true) return { key, status: "ready", address: receiver };
  const { ready } = await import("@/lib/testnet-wallet");
  if (!await ready(receiver, getUsdcIssuer("testnet"))) return { key, status: "repair", legacy: receiver };
  return { key, status: "ready", address: receiver, legacy: receiver };
}

// Share one operation across React strict-mode remounts.
const pending = new Map<string, Promise<Wallet>>();

export function useMerchantWallet(account: Account | undefined, slug = "", configured?: string, merchantOwner?: string) {
  const [wallet, setWallet] = useState<Wallet>();
  const [attempt, setAttempt] = useState(0);
  const owner = account && (merchantOwner || account.address.toLowerCase());
  const key = owner && !configured && getStellarNetwork() === "testnet" ? owner + ":" + slug : "";
  useEffect(() => {
    if (!key || !owner) return;
    let active = true;
    const task = pending.get(key) || provision(owner, slug, key).finally(() => pending.delete(key));
    pending.set(key, task);
    void task.then(result => {
      if (active) setWallet(result);
    }, error => {
      if (active) setWallet({ key, status: error?.message === "owner" ? "owner" : "error" });
    });
    return () => { active = false; };
  }, [key, owner, slug, attempt]);

  const state: Wallet | undefined = !key ? undefined :
    wallet?.key === key ? wallet : { key, status: "checking" };
  async function retry() {
    if (!account || !state?.legacy || state.status !== "repair") {
      setWallet(undefined);
      setAttempt(a => a + 1);
      return;
    }
    // Only an explicit click may prompt the original owner to repair a legacy account.
    setWallet({ ...state, status: "recovering" });
    try {
      const { activate } = await import("@/lib/testnet-wallet");
      await activate(await recover(account, slug, state.legacy), getUsdcIssuer("testnet"));
      setWallet(undefined);
      setAttempt(a => a + 1);
    } catch {
      setWallet(current => current?.key === key ? state : current);
    }
  }
  return { address: configured || state?.address, status: state?.status, legacy: !!state?.legacy, retry };
}

export function WalletSetup({ wallet }: { wallet: ReturnType<typeof useMerchantWallet> }) {
  const { status } = wallet;
  if (!status || status === "ready" || status === "checking") return null;
  const labels = {
    recovering: "Approve the recovery message to resume payment setup.",
    repair: "Your existing payment account needs a recovery signature to finish setup.",
    error: "Payment setup is unavailable. Try again in a minute. You can still create invoices.",
    owner: "Sign in as the business owner to finish payment setup.",
  };
  return <p role="status" className="text-sm text-muted-foreground">{labels[status]}{" "}
    {(status === "repair" || status === "error") &&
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
    if (!address) return;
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
      {" · USDC enabled"}
      {wallet.legacy && <>{" · "}
      <ConfirmAction
        trigger={<button className="underline" type="button" disabled={busy}>Back up secret key</button>}
        title="Download your secret key?"
        description="Anyone with this file can control your Stellar test wallet. Store it securely and never share it."
        action="Download key"
        onConfirm={() => void download()}
      /></>}
      {failed && " Backup failed. Use the original signing wallet."}
    </>}
  </div>;
}
