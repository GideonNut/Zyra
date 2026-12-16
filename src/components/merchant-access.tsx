"use client";

import Link from "next/link";

import { useCallback, useEffect, useState } from "react";
import { useActiveAccount } from "thirdweb/react";
import { ConnectButton } from "./connect-button";
import { DisconnectButton } from "./disconnect-button";
import { Button } from "./ui/button";
import type { KycState } from "@/lib/merchant/kyc";

export type Merchant = {
  testPaystack?: boolean; name?: string; slug?: string; authorized: boolean; state: KycState; mode: "sandbox" | "live";
};
export async function merchantRequest(action: string, owner: string, data = {}) {
  const res = await fetch("/api/merchant", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...data, action, owner }),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || "Please try again.");
  return result;
}

export function useMerchant(slug?: string) {
  const account = useActiveAccount();
  const owner = account?.address.toLowerCase() || "";
  const key = owner + ":" + (slug || "");
  const [result, setResult] = useState<{ key: string; data?: Merchant; error?: string }>();
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    if (!owner) return;
    try {
      const data = await merchantRequest("status", owner, { slug });
      setResult({ key, data });
    } catch (e) {
      setResult({ key, error: e instanceof Error ? e.message : "Sign in again." });
    }
  }, [key, owner, slug]);
  useEffect(() => {
    setResult(undefined);
    void refresh();
  }, [refresh]);
  async function signIn() {
    if (!account || busy) return;
    setBusy(true);
    try {
      const { message } = await merchantRequest("challenge", owner);
      const signature = await account.signMessage({ message });
      await merchantRequest("login", owner, { signature });
      await refresh();
    } catch {
      setResult({ key, error: "Could not sign in. Confirm the wallet message and try again." });
    } finally { setBusy(false); }
  }
  const current = result?.key === key ? result : undefined;
  return { owner, data: current?.data, error: current?.error, signIn, busy, refresh };
}

export function MerchantLogin({ access }: { access: ReturnType<typeof useMerchant> }) {
  return <main className="mx-auto max-w-md space-y-5 px-5 py-16">
    <Link href="/" className="font-semibold">Zyra</Link>
    <h1 className="text-2xl font-semibold">Merchant sign-in</h1>
    {!access.owner ? <>
      <p>Use your business email or connect the wallet you’ll use to manage your business.</p>
      <ConnectButton id="email" isEmailSignIn className="w-full">Sign in with email</ConnectButton>
      <ConnectButton id="io.metamask" className="w-full" variant="outline">Connect MetaMask</ConnectButton>
      <Link href="/" className="block text-sm underline">Other wallets</Link>
    </> : <>
      <p className="break-all text-sm text-muted-foreground">{access.owner}</p>
      {access.data && !access.data.authorized ? <p>Only the registered owner can open this business. Switch wallets or contact Zyra if your company has no owner yet.</p> :
        access.error ? <>
          <p role="alert">{access.error}</p>
          <Button className="w-full" disabled={access.busy} onClick={access.signIn}>{access.busy ? "Confirm in your wallet…" : "Sign in with wallet"}</Button>
          <p className="text-sm text-muted-foreground">The signature confirms wallet ownership. It costs no gas.</p>
        </> : <p>Checking your account…</p>}
      <DisconnectButton />
    </>}
  </main>;
}

export function MerchantBar({ merchant, slug }: { merchant: Merchant; slug?: string }) {
  const ready = merchant.state === "approved";
  return <section className="my-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 text-sm">
    <div><strong>{ready ? (merchant.mode === "sandbox" ? "Test payments enabled" : "Identity verified") : "Payments locked"}</strong>
      {!ready && <p className="text-muted-foreground">Complete identity verification to receive payments.</p>}</div>
    <nav className="flex flex-wrap gap-4 font-medium underline underline-offset-4">
      {!slug && <Link href={merchant.slug ? "/c/" + merchant.slug : "/onboarding"}>{merchant.name || "Register a business"}</Link>}
      <Link href="/kyc">{ready ? "KYC status" : "Verify identity"}</Link>
      <Link href={slug ? "/sales?company=" + encodeURIComponent(slug) : "/sales"}>Daily sales</Link>
    </nav>
  </section>;
}
