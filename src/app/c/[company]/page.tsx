"use client";

import { ConnectButton, WalletConnectButton } from "@/components/connect-button";
import { FileText } from "@/design-system/icons";
import { ThemeToggle } from "@/components/theme-toggle";
import { useBrand } from "@/contexts/brand-context";
import { useTheme } from "@/contexts/theme-context";
import { MerchantSkeleton } from "@/components/merchant-access";
import { useActiveAccount, useIsAutoConnecting } from "thirdweb/react";
import { useState, useEffect } from "react";
import Image from "next/image";
import { claimMessage, ownerInvitationsEnabled } from "@/lib/company-claim";
import { DisconnectButton } from "@/components/disconnect-button";
import { Button } from "@/components/ui/button";
import Home from "../../page";

import { useHydrated } from "@/hooks/use-hydrated";

export default function CompanyPage() {
  const { slug } = useBrand();
  return <CompanySignIn key={slug} />;
}

function CompanySignIn() {
  const { brand, slug } = useBrand();
  const { theme } = useTheme();
  const connecting = useIsAutoConnecting();
  const account = useActiveAccount();
  const isClient = useHydrated();
  const storageKey = "zyra-owner:" + slug;
  const [invitation, setInvitation] = useState(() => {
    if (!ownerInvitationsEnabled || typeof window === "undefined") return "";
    return /^#owner=([a-f0-9]{64})$/.exec(location.hash)?.[1] || sessionStorage.getItem(storageKey) || "";
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const match = /^#owner=([a-f0-9]{64})$/.exec(location.hash);
    if (!ownerInvitationsEnabled) {
      if (match) history.replaceState(history.state, "", location.pathname + location.search);
      sessionStorage.removeItem(storageKey);
      return;
    }
    if (match) {
      sessionStorage.setItem(storageKey, match[1]);
      history.replaceState(history.state, "", location.pathname + location.search);
    }
  }, [storageKey]);

  function dismiss() {
    sessionStorage.removeItem(storageKey);
    setInvitation("");
    setError("");
  }

  async function claim() {
    if (!slug || !account || busy) return;
    const owner = account.address.toLowerCase();
    setBusy(true);
    setError("");
    try {
      const message = await claimMessage(slug, owner, invitation);
      const signature = await account.signMessage({ message });
      const res = await fetch("/api/company-ownership", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "claim", slug, owner, token: invitation, signature }),
      });
      if (res.ok) dismiss();
      else setError("This link or signature is invalid. Ask the admin for a fresh link if needed.");
    } catch {
      setError("Ownership could not be confirmed. Check your wallet and try again.");
    } finally { setBusy(false); }
  }

  if (!isClient || (!account && connecting)) return <MerchantSkeleton title="Dashboard" />;
  if (ownerInvitationsEnabled && isClient && account && invitation) {
    return <main className="mx-auto max-w-md space-y-4 px-6 py-16">
      <h1 className="text-2xl font-semibold">Confirm company ownership</h1>
      <p>Only continue if you own <strong>{brand?.name || slug}</strong> (/c/{slug}).
        Your signature links this wallet to the company for Stellar setup.</p>
      <p className="break-all font-mono text-sm">{account.address}</p>
      {error && <p role="alert">{error}</p>}
      <Button className="w-full" onClick={claim} disabled={busy}>{busy ? "Verifying…" : "Sign and claim company"}</Button>
      {!busy && <div className="flex justify-between">
        <DisconnectButton variant="outline">Switch wallet</DisconnectButton>
        <Button variant="ghost" onClick={dismiss}>Skip</Button>
      </div>}
    </main>;
  }

  // If user is signed in, show the full dashboard
  if (isClient && account?.address) {
    return <Home />;
  }

  // Otherwise, show the sign-in card
  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="border-b border-border/50 bg-card/50 backdrop-blur-sm">
        <div className="container mx-auto px-6 py-4">
          <div className="flex items-center justify-between">
            {brand?.assets?.logo?.[theme] ? (
              <div className="flex items-center gap-3">
                <Image
                  src={brand.assets.logo[theme]!}
                  alt={brand.assets.logo[theme] === "/zyra-logo.png" ? "Zyra" : brand.name || "Company"}
                  width={120}
                  height={24}
                  className="h-6 w-auto"
                />
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <FileText className="size-6" />
                <h1 className="text-xl font-bold">Zyra</h1>
              </div>
            )}
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="container mx-auto px-6 py-16">
        <div className="flex items-center justify-center min-h-[calc(100vh-120px)]">
          <div className="bg-card border border-border rounded-lg p-8 shadow-lg max-w-md w-full">
            <div className="text-center mb-8">
              <h2 className="text-2xl font-bold mb-3">Sign in</h2>
              <p className="text-muted-foreground">Connect your wallet to start creating invoices</p>
            </div>

            <div className="space-y-4">
              <ConnectButton id="email" isEmailSignIn variant="outline" className="flex items-center justify-center gap-2 h-10 px-3 w-full">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 12a4 4 0 10-8 0 4 4 0 008 0zm0 0v1.5a2.5 2.5 0 005 0V12a9 9 0 10-9 9m4.5-1.206a8.959 8.959 0 01-4.5 1.207" />
                </svg>
                Sign in with Email
              </ConnectButton>
              
              <div className="grid grid-cols-2 gap-3">
                <ConnectButton id="io.metamask" variant="outline" className="flex items-center justify-center gap-2 h-10 px-3">
                  <Image unoptimized width={20} height={20} src="https://upload.wikimedia.org/wikipedia/commons/3/36/MetaMask_Fox.svg" alt="MetaMask" className="w-5 h-5" />
                  MetaMask
                </ConnectButton>
                <ConnectButton id="com.coinbase.wallet" variant="outline" className="flex items-center justify-center gap-2 h-10 px-3">
                  <Image unoptimized width={20} height={20} src="https://avatars.githubusercontent.com/u/18060234?s=280&v=4" alt="Coinbase" className="w-5 h-5 rounded" />
                  Coinbase
                </ConnectButton>
                <ConnectButton id="io.rabby" variant="outline" className="flex items-center justify-center gap-2 h-10 px-3">
                  <Image unoptimized width={20} height={20} src="https://rabby.io/assets/images/logo-128.png" alt="Rabby" className="w-5 h-5 rounded" />
                  Rabby
                </ConnectButton>
                <ConnectButton id="me.rainbow" variant="outline" className="flex items-center justify-center gap-2 h-10 px-3">
                  <Image unoptimized width={20} height={20} src="https://rainbow.me/favicon.ico" alt="Rainbow" className="w-5 h-5 rounded" />
                  Rainbow
                </ConnectButton>
              </div>
              <WalletConnectButton />
            </div>

            <div className="mt-6 text-center">
              <p className="text-sm text-muted-foreground">
                Secure connection through your wallet
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
