"use client";

import Link from "next/link";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { MerchantLogin, merchantRequest, useMerchant } from "@/components/merchant-access";
import { Button } from "@/components/ui/button";

const copy = {
  new: "Verify your identity to receive payments.",
  resume: "You have an unfinished identity check.",
  pending: "Your verification is under review. Payments stay locked until approval.",
  declined: "Verification was declined. Check your details before trying again.",
  expired: "The verification expired. Start a new check.",
  approved: "Identity verified. Opening your dashboard…",
  unavailable: "Verification is unavailable. Payments are paused. You can still open your dashboard.",
};

export default function Verification() {
  const access = useMerchant(undefined, "kyc");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const { data, refresh } = access;
  const state = data?.state;
  const dashboard = data?.slug ? "/c/" + encodeURIComponent(data.slug) : "/";

  useEffect(() => {
    // Only a fresh merchant API decision can authorize a redirect. Didit's
    // return parameters are browser-controlled and may precede the decision.
    if (state === "approved") router.replace(dashboard);
  }, [state, dashboard, router]);

  useEffect(() => {
    if (!state || state === "approved" || busy) return;
    const returned = new URLSearchParams(window.location.search).has("verificationSessionId");
    const waiting = state === "pending" || state === "resume" || (returned && state === "unavailable");
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    let checking = false;
    let attempts = 0;

    function schedule() {
      if (waiting && attempts < 10 && !cancelled && !document.hidden) {
        timer = setTimeout(recheck, attempts < 3 ? 2500 : 10000);
      }
    }
    async function recheck() {
      clearTimeout(timer);
      if (cancelled || document.hidden || checking) return;
      checking = true;
      attempts++;
      await refresh();
      checking = false;
      schedule();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void recheck();
    }
    schedule();
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("pageshow", restore);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("pageshow", restore);
    };
  }, [state, busy, refresh]);

  if (!data || !state) return <MerchantLogin access={access} />;
  const { mode, name } = data;
  if (state === "approved") return <main className="mx-auto max-w-lg space-y-4 px-5 py-12">
    <p role="status">{copy.approved}</p>
    <Link className="block underline" replace href={dashboard}>Open dashboard</Link>
  </main>;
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
    <Link className="block underline" href={dashboard}>Open dashboard</Link>
  </main>;
}
