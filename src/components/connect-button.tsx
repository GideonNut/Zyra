"use client";

import { Button } from "@/components/ui/button";
import { useConnect, useConnectModal, useActiveWallet } from "thirdweb/react";
import { createWallet, injectedProvider, walletConnect, WalletId } from "thirdweb/wallets";
import { inAppWallet, preAuthenticate } from "thirdweb/wallets";
import { cn } from "@/lib/utils";
import { client } from "@/lib/constants";
import { useState } from "react";

interface ConnectButtonProps {
  id: string;
  children?: React.ReactNode;
  className?: string;
  variant?: "default" | "destructive" | "outline" | "secondary" | "ghost" | "link";
  size?: "default" | "sm" | "lg" | "icon";
  title?: string;
  isEmailSignIn?: boolean;
}

export function ConnectButton({
  id,
  children,
  className,
  variant = "default",
  size = "default",
  title,
  isEmailSignIn = false,
  ...props
}: ConnectButtonProps) {
  const { connect, isConnecting } = useConnect();
  const activeWallet = useActiveWallet();
  const [email, setEmail] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);

  const [notice, setNotice] = useState("");

  const handleConnect = () => {
    if (isEmailSignIn) {
      setShowEmailForm(true);
      return;
    }

    connect(async () => {
      // Standard wallet connection
      const wallet = createWallet(id as WalletId);

      // if user has wallet installed, connect to it
      if (injectedProvider(id as WalletId)) {
        await wallet.connect({ client });
      }
      // open WalletConnect modal so user can scan the QR code and connect
      else {
        await wallet.connect({
          client,
          walletConnect: { showQrModal: true },
        });
      }

      // return the wallet to set it as active wallet
      return wallet;
    });
  };

  const handleSendCode = async () => {
    if (!email.trim() || sendingCode || isConnecting) return;
    setSendingCode(true);
    setNotice("");
    try {
      await preAuthenticate({ client, strategy: "email", email: email.trim() });
      setVerificationCode("");
      setCodeSent(true);
      setNotice("Check your email for a new sign-in code.");
    } catch {
      setNotice("We couldn’t send a code. Check your email address and try again.");
    } finally {
      setSendingCode(false);
    }
  };

  const handleEmailSignIn = async () => {
    if (!email.trim() || !verificationCode.trim() || isConnecting || sendingCode) return;
    setNotice("");
    const account = await connect(async () => {
      const wallet = inAppWallet();
      await wallet.connect({
        client, strategy: "email", email: email.trim(), verificationCode: verificationCode.trim(),
      });
      return wallet;
    });
    if (!account) setNotice("We couldn’t verify that code. Try again or request a new code.");
  };

  const isConnected = isEmailSignIn ? activeWallet?.id === "inApp" : activeWallet?.id === id;

  if (showEmailForm) {
    return (
      <div className="space-y-2">
        <input
          type="email"
          autoComplete="email"
          aria-label="Email address"
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void handleSendCode(); } }}
          placeholder="Enter your email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full px-3 py-2 border border-border rounded-md"
          disabled={codeSent || sendingCode}
        />
        {!codeSent ? (
          <Button
            onClick={handleSendCode}
            disabled={!email || sendingCode}
            variant={variant}
            size={size}
            className={cn(className, "w-full")}
          >
            {sendingCode ? "Sending..." : "Send Verification Code"}
          </Button>
        ) : (
          <>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-label="Verification code"
              disabled={isConnecting || sendingCode}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void handleEmailSignIn(); } }}
              placeholder="Enter verification code"
              value={verificationCode}
              onChange={(e) => setVerificationCode(e.target.value)}
              className="w-full px-3 py-2 border border-border rounded-md"
            />
            <div className="flex gap-2">
              <Button
                onClick={handleEmailSignIn}
                disabled={isConnecting || sendingCode || !verificationCode.trim()}
                variant={variant}
                size={size}
                className={cn(className, "flex-1")}
              >
                {isConnecting ? "Signing you in…" : "Sign in"}
              </Button>
              <Button
                onClick={handleSendCode}
                variant="outline"
                size={size}
                disabled={sendingCode || isConnecting}
              >
                {sendingCode ? "Sending..." : "Resend"}
              </Button>
            </div>
          </>
        )}
        {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
        <Button
          onClick={() => {
            setNotice("");
            setShowEmailForm(false);
            setCodeSent(false);
            setSendingCode(false);
            setEmail("");
            setVerificationCode("");
          }}
          variant="outline"
          size={size}
          className="w-full"
          disabled={sendingCode || isConnecting}
        >
          Cancel
        </Button>
      </div>
    );
  }

  return (
    <Button
      onClick={handleConnect}
      disabled={isConnected || isConnecting}
      variant={variant}
      size={size}
      className={cn(className)}
      title={title}
      {...props}
    >
      {isConnecting ? "Connecting..." : children || (isConnected ? "Connected" : "Connect Wallet")}
    </Button>
  );
}

// A single connector opens Thirdweb's standalone pairing screen directly.
// Named wallet buttons retain their existing injected and QR fallbacks.
export function WalletConnectButton() {
  const { connect, isConnecting } = useConnectModal();
  const [failed, setFailed] = useState(false);

  async function pair() {
    setFailed(false);
    try {
      await connect({
        client,
        wallets: [walletConnect()],
        title: "WalletConnect",
        size: "compact",
        showAllWallets: false,
      });
    } catch (error) {
      // Thirdweb rejects without a reason when the user closes the modal.
      if (error) setFailed(true);
    }
  }

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" className="h-10 w-full gap-2" onClick={pair} disabled={isConnecting}>
        <svg aria-hidden="true" viewBox="0 0 32 20" className="h-5 w-5" fill="none" stroke="#3396ff" strokeWidth="3.5" strokeLinejoin="round">
          <path d="M3 7Q16 -4 29 7M2 10l7 7 7-7 7 7 7-7" />
        </svg>
        WalletConnect
      </Button>
      {failed && <p role="alert" className="text-sm text-destructive">Could not open WalletConnect. Please try again.</p>}
    </div>
  );
}
