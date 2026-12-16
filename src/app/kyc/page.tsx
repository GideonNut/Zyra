"use client";

import Link from "next/link";

import { useState } from "react";
import { MerchantLogin, merchantRequest, useMerchant } from "@/components/merchant-access";
import { Button } from "@/components/ui/button";

const copy = {
  new: "Verify your identity to receive payments.",
  resume: "You have an unfinished identity check.",
  pending: "Your verification is under review. Payments stay locked until approval.",
  declined: "Verification was declined. Check your details before trying again.",
  expired: "The verification expired. Start a new check.",
  approved: "Identity verified",
  unavailable: "Verification is unavailable. Payments are paused. You can still open your dashboard.",
};

export default function Verification() {
  const access = useMerchant();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!access.data) return <MerchantLogin access={access} />;
  const { state, mode, slug, name } = access.data;
  async function check(start: boolean) {
    setBusy(true);
    setError("");
    try {
      if (start) {
        const result = await merchantRequest("start", access.owner);
        if (result.url) { location.assign(result.url); return; }
        if (result.state === "unavailable") setError("Could not start verification. Please try again later.");
      }
      await access.refresh();
    } catch { setError("Unable to check verification. Sign in again."); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto max-w-lg space-y-5 px-5 py-12">
    <p className="font-medium">{name || "Zyra"}</p>
    <h1 className="text-3xl font-semibold">Identity verification</h1>
    <section className="space-y-4 rounded-xl border bg-card p-5">
      {mode === "sandbox" && <p className="text-sm font-semibold">Sandbox · Simulated verification for test payments only</p>}
      <p role="status">{copy[state]}</p>
      {["new","resume","declined","expired"].includes(state) && <>
        <p className="text-sm text-muted-foreground">Didit handles the identity check. Have your government ID ready for a live check. Zyra stores the session reference and checks the decision directly with Didit.</p>
        <Button className="w-full" disabled={busy} onClick={() => check(true)}>{state === "resume" ? "Resume verification" : "Continue to Didit"}</Button>
      </>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button disabled={busy} variant="outline" className="w-full" onClick={() => check(false)}>Refresh status</Button>
    </section>
    <Link className="block underline" href={slug ? "/c/" + slug : "/"}>Open dashboard</Link>
  </main>;
}
