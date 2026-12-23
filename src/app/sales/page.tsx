"use client";

import { localShop, useLocalSessionRefresh } from "@/components/local-shop";
import Link from "next/link";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { MerchantLogin, MerchantSkeleton, useMerchant } from "@/components/merchant-access";
import { Button } from "@/components/ui/button";
import { csv, dayOf, decimal, type Report } from "@/lib/merchant/report";

function Sales() {
  useLocalSessionRefresh();
  const params = useSearchParams();
  const context = localShop ? params.get("context") || "" : "";
  const slug = localShop ? undefined : params.get("company") || undefined;
  const access = useMerchant(slug);
  const [day, setDay] = useState(() => dayOf(Date.now()));
  const [result, setResult] = useState<{ report: Report; canClose?: boolean; name?:string; history: string[]; key: string }>();
  const [error, setError] = useState("");
  const [confirmDay, setConfirmDay] = useState("");
  const [busy, setBusy] = useState(false);
  const owner = access.data?.merchantOwner || access.owner;
  const authorized = localShop || access.data?.authorized;
  const key = [owner, slug, day, context].join(":");
  const report = result?.key === key ? result.report : undefined;
  const load = useCallback(async (action: "read" | "close") => {
    if (!authorized) return;
    setConfirmDay("");
    setBusy(true);
    setError("");
    try {
      const response = await fetch(localShop ? "/api/sandbox" : "/api/sales", {
        method: "POST", headers: { "Content-Type": "application/json", ...(localShop ? {"x-shop-session":context} : {}) },
        body: JSON.stringify(localShop ? { key: action === "close" ? crypto.randomUUID() : undefined, command: { action, day } } : { owner, action, slug, day }),
      });
      if (localShop && [401,409].includes(response.status)) { location.replace("/"); return; }
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      setResult({ ...data, key });
    } catch (e) {
      setResult(undefined);
      setError(e instanceof Error ? e.message : "Refresh to check your report.");
    } finally { setBusy(false); }
  }, [owner, slug, day, key, authorized, context]);
  useEffect(() => { void load("read"); }, [load]);
  if (!localShop && access.restoring) return <MerchantSkeleton title="Daily sales" />;
  if (!authorized) return <MerchantLogin access={access} />;
  function download(snapshot: Report) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv(snapshot)], { type: "text/csv;charset=utf-8" }));
    link.download = "zyra-" + (slug || "personal") + "-" + snapshot.day + ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
  return <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
    <Link className="text-sm underline" href={slug ? "/c/" + slug : "/"}>Back to dashboard</Link>
    <div><p className="text-sm text-muted-foreground">{localShop ? result?.name || "Local test shop" : slug || "Personal"} · Ghana time (GMT)</p>
      <h1 className="text-3xl font-semibold">Daily sales</h1></div>
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm">Business date<input type="date" className="block rounded-md border bg-background p-2"
        disabled={busy} max={dayOf(Date.now())} value={day} onChange={e => { if (e.target.value) setDay(e.target.value); }} /></label>
      <Button variant="outline" disabled={busy} onClick={() => load("read")}>Refresh</Button>
    </div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {busy && <div aria-busy="true" className="h-24 rounded-xl bg-muted motion-safe:animate-pulse" />}
    {report && <>
      <section className="space-y-4 rounded-xl border bg-card p-5">
        <h2 className="font-semibold">{report.closedAt ? "Closed · " + new Date(report.closedAt).toUTCString() : "Open for reconciliation"}</h2>
        <div className="flex flex-wrap gap-3 text-sm">{(["paid","pending","unpaid","failed","review"] as const).map(status =>
          <span key={status}>{report.rows.filter(row => row.status === status).length} {status}</span>)}</div>
        {!report.totals.length && <p>No completed sales for this day.</p>}
        {report.totals.map(total => <div key={total.currency} className="border-t pt-3">
          <strong className="text-xl">{total.gross} {total.currency}</strong>
          <p className="text-sm">Fees {total.fees ?? "unavailable"} · Net {total.net ?? "unavailable"}</p>
        </div>)}
        <p className="text-sm text-muted-foreground">Only confirmed sales count toward totals. Fees and net are shown when known. Late receipts appear on the next open day. Closing saves this report and leaves your funds untouched.</p>
        <div className="flex flex-wrap gap-3">
          {!report.closedAt && (!localShop || result?.canClose) && <Button disabled={busy} onClick={() => {
            if (localShop) {
              if (confirmDay === day) void load("close");
              else setConfirmDay(day);
              return;
            }
            if (confirm("Close sales for " + day + "? This report cannot be changed. No funds will move.")) void load("close");
          }}>{confirmDay === day ? "Confirm close" : "Close sales"}</Button>}
          {confirmDay === day && <Button variant="outline" onClick={() => setConfirmDay("")}>Cancel</Button>}
          <Button variant="outline" onClick={() => download(report)}>Download CSV</Button>
        </div>
      </section>
      {result?.history.length ? <nav className="flex flex-wrap gap-3 text-sm">Saved reports {result.history.map(date =>
        <button key={date} disabled={busy} className="underline" onClick={() => setDay(date)}>{date}</button>)}</nav> : null}
      <ul className="divide-y">{report.rows.map(row => <li key={row.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
        <div className="min-w-0"><strong>{row.method} · {row.status}</strong><p className="break-all text-muted-foreground">{row.id}</p>
          <time>{new Date(row.time).toUTCString()}</time></div>
        <span>{decimal(row.amount, row.decimals)} {row.currency}</span>
      </li>)}</ul>
    </>}
  </main>;
}

export default function SalesPage() {
  return <Suspense fallback={<MerchantSkeleton title="Daily sales" />}><Sales /></Suspense>;
}
