"use client";
import { shopApi } from "@/lib/merchant/shop-api";

import { useEffect, useRef, useState } from "react";
import { Download, RefreshCw, LockKeyhole, CheckCircle2 } from "@/design-system/icons";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { Invoice } from "@/lib/invoice-filtering";
import { csv, dayOf, decimal, type Report } from "@/lib/merchant/report";

type Props = {
  context: string;
  business: string;
  slug: string;
  canReadHistory: boolean;
  invoices: Invoice[];
};
type Result = { report: Report; canClose: boolean; history: string[] };

function money(value: string | null, currency: string) {
  if (value === null) return "Unknown";
  const [whole, fraction = ""] = value.split(".");
  const amount = BigInt(whole).toLocaleString("en-GH") + "." + fraction.padEnd(2, "0");
  return currency === "GHS" ? "GH₵" + amount : amount + " " + currency;
}

function download(report: Report, slug: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv(report)], { type: "text/csv;charset=utf-8" }));
  link.download = "zyra-" + slug + "-" + report.day + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

async function requestReport(context: string, day: string, signal?: AbortSignal, key?: string): Promise<Result> {
  const response = await fetch(shopApi, {
    method: "POST", signal,
    headers: { "Content-Type": "application/json", "x-shop-session": context },
    body: JSON.stringify({ key, command: { action: key ? "close" : "read", day } }),
  });
  if (response.status === 401 || response.status === 409) location.replace("/");
  if (!response.ok) throw Error("Report unavailable");
  return response.json();
}

export function DailySales({ context, business, slug, canReadHistory, invoices }: Props) {
  const [today, setToday] = useState(() => dayOf(Date.now()));
  const [selected, setSelected] = useState("");
  const day = selected || today;
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const reading = useRef<AbortController | null>(null);
  const [closing, setClosing] = useState(false);
  const report = result?.report.day === day ? result.report : undefined;
  const closed = !!result?.report.closedAt;
  const busy = closing || (!report && !error);
  const titles = new Map(invoices.map(i => [i.reference || i.id, i.title]));

  useEffect(() => {
    const timer = setInterval(() => setToday(dayOf(Date.now())), 30000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (closing || closed || error) return;
    const controller = new AbortController();
    reading.current = controller;
    requestReport(context, day, controller.signal).then(data => {
      if (!controller.signal.aborted) {
        setError("");
        setResult(data);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError("Couldn’t load sales. Try refreshing the report.");
    });
    return () => controller.abort();
  }, [context, day, refresh, invoices, closing, closed, error]);

  function reload(date: string) {
    setConfirmation("");
    setError("");
    setResult(undefined);
    setSelected(date);
    setRefresh(value => value + 1);
  }

  async function closeDay() {
    if (busy || !result?.canClose || !report || report.closedAt || confirmation !== day) return;
    reading.current?.abort();
    setSelected(day);
    setClosing(true);
    setConfirmation("");
    try {
      setResult(await requestReport(context, day, undefined, crypto.randomUUID()));
    } catch {
      setResult(undefined);
      setError("Couldn’t confirm the close. Refresh to check the saved report before trying again.");
    } finally {
      setClosing(false);
    }
  }

  return <div className="daily">
    <div className="daily-heading">
      <div className="work-identity">
        <div><p>{business} · Ghana time (GMT)</p><h1>Daily sales</h1></div>
      </div>
      <div className="daily-controls">
        {canReadHistory ? <input type="date" aria-label="Business date" value={day} max={today}
          disabled={closing} onChange={event => {
            const date = event.target.value;
            if (date && date <= today) reload(date);
          }} /> : <time>{day}</time>}
        <Button variant="outline" aria-label="Refresh report" title="Refresh report"
          disabled={busy} onClick={() => reload(selected)}><RefreshCw size={16} /></Button>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    {!report && !error && <div className="work-card" role="status">Loading sales…</div>}
    {report && <>
      {report.totals.map(total => (
        <div className="work-metrics daily-totals" data-sales="true" key={total.currency}>
          {([["Gross sales", total.gross], ["Fees", total.fees], ["Net sales", total.net]] as const).map(([label, value]) =>
            <Card key={label}><CardContent>
              <p>{label}</p><p>{money(value, total.currency)}</p>
            </CardContent></Card>)}
        </div>
      ))}
      <section aria-label="Daily report">
        <div className="daily-strip">
          <span className="daily-state" data-closed={!!report.closedAt}>
            {report.closedAt ? <><CheckCircle2 size={16}/> Closed · {new Date(report.closedAt).toUTCString()}</> : "Open for reconciliation"}
          </span>
          <div className="daily-controls">
            <Button variant="outline" onClick={() => download(report, slug)}><Download />Download CSV</Button>
            {!report.closedAt && result?.canClose && confirmation !== day &&
              <Button disabled={closing} onClick={() => setConfirmation(day)}><LockKeyhole />{closing ? "Closing…" : "Close sales"}</Button>}
          </div>
        </div>
        <div className="work-card daily-transactions">
          {confirmation === day && !report.closedAt &&
            <div className="daily-confirm" role="group" aria-label="Confirm daily close">
              <div><strong>Close sales for {business} on {day}?</strong>
                <p>This saves a permanent report. Late payments count on the next open day. No funds will move.</p></div>
              <div className="daily-controls">
                <Button variant="outline" onClick={() => setConfirmation("")}>Cancel</Button>
                <Button onClick={closeDay}>Confirm close</Button>
              </div>
            </div>}
          <div className="daily-heading">
            <h2>Transactions</h2>
            <div className="work-counts">
              {(["paid","unpaid","pending","failed","review"] as const).map(status => {
                const count = report.rows.filter(row => row.status === status).length;
                return count ? <span key={status} data-status={status}>{count} {status}</span> : null;
              })}
            </div>
          </div>
          {!report.rows.length ? <p className="daily-empty">No sales recorded for this date.</p> :
            <table>
              <thead><tr><th>Invoice</th><th>Time (GMT)</th><th>Method</th><th>Status</th><th>Amount</th></tr></thead>
              <tbody>{report.rows.map(row => {
                const time = new Date(row.time).toISOString().slice(11,16);
                return <tr key={row.id}>
                  <td><strong>{titles.get(row.id) || row.method}</strong>
                    <small title={row.id}>{row.id.length > 16 ? "Ref · " + row.id.slice(-8) : row.id}</small><span className="daily-mobile">{row.method} · {time} GMT</span></td>
                  <td>{time}</td><td>{row.method}</td>
                  <td><span className="daily-badge" data-status={row.status}>{row.status}</span></td>
                  <td>{money(decimal(row.amount, row.decimals), row.currency)}</td>
                </tr>;
              })}</tbody>
            </table>}
          {!!report.rows.length && <p className="daily-note">Only paid sales count toward totals.</p>}
        </div>
      </section>
      {!!result?.history.length && canReadHistory &&
        <nav className="daily-controls" aria-label="Saved reports">Saved reports
          {result.history.map(date => <Button variant="outline" key={date} disabled={busy || day === date}
            onClick={() => reload(date)}>{date}</Button>)}
        </nav>}
    </>}
  </div>;
}
