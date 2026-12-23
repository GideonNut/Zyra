"use client";

import { useState } from "react";
import { getUserEmail, inAppWallet, preAuthenticate, type Account } from "thirdweb/wallets";
import { client } from "@/lib/constants";
import { merchantRequest } from "@/lib/merchant/client-session";
import { Button } from "./ui/button";

export function EmailAccess({ account, email, linked, refresh }: {
  account: Account; email: string; linked: boolean; refresh: () => Promise<void>;
}) {
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const owner = account.address.toLowerCase();
  async function change() {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      if (linked) {
        await merchantRequest("unlinkLogin", owner);
      } else if (!sent) {
        await preAuthenticate({ client, strategy: "email", email });
        setSent(true);
        return;
      } else {
        // Keep the original wallet active until both accounts approve the grant.
        const wallet = inAppWallet();
        const login = await wallet.connect({ client, strategy: "email", email, verificationCode: code.trim() });
        const verified = await getUserEmail({ client });
        if (verified?.toLowerCase() !== email.toLowerCase()) throw Error();
        const alias = login.address.toLowerCase();
        const { message } = await merchantRequest("prepareLink", owner, { alias });
        const proof = await login.signMessage({ message });
        const approval = await account.signMessage({ message });
        await merchantRequest("linkLogin", owner, { alias, signatures: [approval, proof] });
      }
      setSent(false);
      setCode("");
      await refresh();
      setNotice(linked ? "Email access removed." : "You can now sign in with this email.");
    } catch (error) {
      setSent(false);
      setCode("");
      setNotice(error instanceof Error && error.message.includes("Existing merchant profiles")
        ? error.message : "Unable to update sign-in. Please try again.");
    } finally { setBusy(false); }
  }
  return <section className="space-y-2 text-sm">
    <h3 className="font-medium">Email sign-in</h3>
    <p className="break-all">{email}</p>
    {!linked && <p>Only link an inbox you control. Anyone who can sign in with it can manage your business and invoices. Approve once in your original wallet.</p>}
    {sent && <input className="w-full rounded border bg-background p-2" aria-label="Email verification code"
      placeholder="Enter the code from your email" autoComplete="one-time-code" inputMode="numeric"
      value={code} onChange={e => setCode(e.target.value)} />}
    <Button type="button" disabled={busy || (sent && !code.trim())} onClick={change}>
      {busy ? "Please wait…" : linked ? "Remove email access" : sent ? "Verify and link email" : "Send verification code"}
    </Button>
    {notice && <p role="status">{notice}</p>}
  </section>;
}
