"use client";

import { useEffect, useState } from "react";

type Proof = { state: "issued" | "pending" | "settled" | "review"; issue?: string; settlement?: string };

export function InvoiceProof({ reference, paid }: { reference: string; paid: boolean }) {
  const [result, setResult] = useState<{ reference: string; paid: boolean; proof: Proof }>();
  const proof = result?.reference === reference && result.paid === paid ? result.proof : undefined;
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    async function check() {
      try {
        const response = await fetch("/api/invoice-registry?reference=" + encodeURIComponent(reference), { method: "POST" });
        if (response.status === 404) return;
        if (response.ok) {
          const next: Proof = await response.json();
          if (stopped) return;
          setResult({ reference, paid, proof: next });
          if (next.state === "settled" || next.state === "review" || (!paid && next.state === "issued")) return;
        }
      } catch {
        // A temporary registry outage must not interfere with checkout.
      }
      if (!stopped && ++attempts < 24) timer = setTimeout(check, 10000);
    }
    void check();
    return () => { stopped = true; clearTimeout(timer); };
  }, [reference, paid]);

  if (!proof) return null;
  const explorer = "https://stellar.expert/explorer/testnet/tx/";
  return (
    <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-live="polite">
      <span>Stellar Testnet</span>
      {proof.state === "review" ? <span>Invoice record needs review</span> : (
        <>
          {proof.issue && <a className="underline" target="_blank" rel="noreferrer" href={explorer + proof.issue}>Invoice record</a>}
          {proof.settlement && <a className="underline" target="_blank" rel="noreferrer" href={explorer + proof.settlement}>Settlement record</a>}
          {(!proof.issue || (paid && !proof.settlement)) && <span>Recording…</span>}
        </>
      )}
    </div>
  );
}
