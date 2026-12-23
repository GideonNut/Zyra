"use client";

import Link from "next/link";

import { createContext, useContext, useRef, useCallback, useEffect, useState } from "react";
import { useActiveAccount, useActiveWallet, useIsAutoConnecting } from "thirdweb/react";
import { ConnectButton, WalletConnectButton } from "./connect-button";
import { DisconnectButton } from "./disconnect-button";
import { Button } from "./ui/button";
import type { KycState } from "@/lib/merchant/kyc";

import { authenticate, loadSession, merchantRequest, MerchantRequestError } from "@/lib/merchant/client-session";
export { merchantRequest };

export type Merchant = {
  merchantOwner?: string; linked?: boolean; contactEmail?: string;
  testPaystack?: boolean; name?: string; slug?: string; authorized: boolean; state?: KycState; mode: "sandbox" | "live";
};
// Cache presentation data only for the connected account. Every private
// endpoint still validates the HttpOnly session and business ownership.
const SessionContext = createContext<Map<string, Merchant> | null>(null);
export function MerchantProvider({ children }: { children: React.ReactNode }) {
  const owner = useActiveAccount()?.address;
  const [cache] = useState(() => new Map<string, Merchant>());
  useEffect(() => () => cache.clear(), [cache, owner]);
  return <SessionContext.Provider value={cache}>{children}</SessionContext.Provider>;
}

export function useMerchant(slug?: string, view: "dashboard" | "session" | "kyc" = "session") {
  const cache = useContext(SessionContext);
  const connecting = useIsAutoConnecting();
  const [mounted, setMounted] = useState(false);
  const generation = useRef(0);
  const invalidate = useCallback(() => { generation.current++; }, []);
  const account = useActiveAccount();
  const wallet = useActiveWallet();
  const email = wallet?.id === "inApp";
  const owner = account?.address.toLowerCase() || "";
  const key = owner + ":" + (slug || "");
  const [result, setResult] = useState<{ key: string; data?: Merchant; error?: string }>();
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    if (!owner) return;
    const id = ++generation.current;
    try {
      const embedded = email ? () => {
        if (id === generation.current) return wallet.getAccount();
      } : undefined;
      const data: Merchant = await loadSession(owner, slug, view === "kyc" ? "status" : "session", embedded);
      if (id !== generation.current) return;
      cache?.set(key, data);
      setResult({ key, data });
      if (view === "dashboard" && data.authorized) {
        const { state } = await merchantRequest("identity", owner).catch(() => ({ state: "unavailable" }));
        const status = { ...data, state };
        if (id !== generation.current) return;
        cache?.set(key, status);
        setResult({ key, data: status });
      }
    } catch (e) {
      if (id !== generation.current) return;
      cache?.delete(key);
      if (email) {
        if (e instanceof MerchantRequestError) console.warn("Sign-in failed", e.action, e.status);
        else console.warn("Email sign-in interrupted");
      }
      const needsLogin = e instanceof MerchantRequestError && e.status === 401;
      const error = needsLogin && !email ? "Confirm sign-in to continue." :
        needsLogin && e.action !== "login" ? "We couldn’t keep you signed in. Allow cookies for this site and try again." :
        "We couldn’t finish signing you in. Please try again.";
      setResult({ key, error });
    }
  }, [key, owner, slug, cache, view, email, wallet]);
  useEffect(() => {
    setMounted(true);
    setResult(undefined);
    void refresh();
    return invalidate;
  }, [refresh, invalidate]);
  async function signIn() {
    if (!account || busy) return;
    setBusy(true);
    try {
      if (!email) await authenticate(account);
      await refresh();
    } catch {
      setResult({ key, error: "Could not sign in. Confirm the wallet message and try again." });
    } finally { setBusy(false); }
  }
  const current = result?.key === key ? result : undefined;
  const data = current ? current.data : view !== "kyc" && owner ? cache?.get(key) : undefined;
  const restoring = !mounted || (!owner ? connecting : !current && !data);
  return { owner, email, restoring, data, error: current?.error, signIn, busy, refresh };
}

export function MerchantSkeleton({ title = "Zyra" }: { title?: string }) {
  return <main aria-busy="true" className="mx-auto max-w-3xl space-y-6 px-4 py-8">
    <h1 className="text-3xl font-semibold">{title}</h1>
    <div className="h-10 w-44 rounded-lg bg-muted motion-safe:animate-pulse" />
    <div className="h-40 rounded-xl border bg-card motion-safe:animate-pulse" />
  </main>;
}

export function MerchantLogin({ access }: { access: ReturnType<typeof useMerchant> }) {
  if (access.restoring) return <MerchantSkeleton />;
  return <main className="work work-card work-legacy mx-auto max-w-md space-y-5 px-5 py-16">
    <Link href="/" className="font-semibold">Zyra</Link>
    <h1 className="text-2xl font-semibold">Merchant sign-in</h1>
    {!access.owner ? <>
      <p>Use your business email or connect the wallet you’ll use to manage your business.</p>
      <ConnectButton id="email" isEmailSignIn className="w-full">Sign in with email</ConnectButton>
      <ConnectButton id="io.metamask" className="w-full" variant="outline">Connect MetaMask</ConnectButton>
      <WalletConnectButton />
      <Link href="/" className="block text-sm underline">Other wallets</Link>
    </> : access.email ? <>
      {access.data && !access.data.authorized ?
        <p>This sign-in isn’t linked to this business. Connect your original wallet, then open Payment settings → Email sign-in.</p> :
        <>
          <p role="alert">{access.error}</p>
          <Button className="w-full" disabled={access.busy} onClick={access.signIn}>
            {access.busy ? "Signing you in…" : "Try again"}
          </Button>
        </>}
      <DisconnectButton className="w-full">Switch sign-in method</DisconnectButton>
    </> : <>
      <p className="break-all text-sm text-muted-foreground">{access.owner}</p>
      {access.data && !access.data.authorized ? <p>Only the registered owner can open this business. Switch wallets or contact Zyra if your company has no owner yet.</p> :
        access.error ? <>
          <p role="alert">{access.error}</p>
          <Button className="w-full" disabled={access.busy} onClick={access.signIn}>{access.busy ? "Confirm in your wallet…" : "Sign in with wallet"}</Button>
          <p className="text-sm text-muted-foreground">The signature confirms wallet ownership. It costs no gas.</p>
        </> : null}
      <DisconnectButton />
    </>}
  </main>;
}

export function MerchantBar({ merchant, slug, children }: { merchant: Merchant; slug?: string; children?: React.ReactNode }) {
  const ready = merchant.state === "approved";
  return <section className="my-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 text-sm">
    <div>{merchant.state && <><strong>{ready ? (merchant.mode === "sandbox" ? "Test payments enabled" : "Identity verified") : "Payments locked"}</strong>
      {!ready && <p className="text-muted-foreground">Create and share invoices now. Verify your identity to accept online payments.</p>}</>}</div>
    <nav className="flex flex-wrap gap-4 font-medium underline underline-offset-4">
      {merchant.state && !ready && <Link href="/kyc">Verify identity</Link>}
      {!slug && <Link href={merchant.slug ? "/c/" + merchant.slug : "/onboarding"}>{merchant.name || "Register a business"}</Link>}
      <Link href={slug ? "/sales?company=" + encodeURIComponent(slug) : "/sales"}>Daily sales</Link>
      {children}
    </nav>
  </section>;
}
