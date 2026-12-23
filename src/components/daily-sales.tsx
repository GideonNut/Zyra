"use client";
import { useDay } from "./view-options";
import { Loading } from "@/design-system/feedback";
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

function figure(value: string) {
  return value.split(",").map((part, index) =>
    <span key={index}>{index > 0 && <>,<wbr /></>}{part}</span>);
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
  const [selected, setSelected] = useDay("salesDay",today);
  const day = canReadHistory ? selected : today;
  const [limit,setLimit] = useState(15);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const reading = useRef<AbortController | null>(null);
  const [closing, setClosing] = useState(false);
  const report = result?.report.day === day ? result.report : undefined;
  const closed = !!report?.closedAt;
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
    setLimit(15);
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

  const groups = new Map<string, Report["rows"]>();
  for (const row of report?.rows ?? []) {
    const ref = row.invoiceRef ?? row.id;
    if (!groups.has(ref)) groups.set(ref, []);
    groups.get(ref)!.push(row);
  }
  for (const rows of groups.values()) {
    rows.sort((a, b) => Number(a.status === "unpaid") - Number(b.status === "unpaid") || a.time.localeCompare(b.time));
  }
  return <div className="daily">
    <div className="daily-heading">
      <div className="work-identity">
        <h1>Daily sales</h1>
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
    {!report && !error && <div className="work-card"><Loading>Loading sales…</Loading></div>}
    {report && <>
      {report.totals.map(total => (
        <div className="work-metrics daily-totals" data-sales="true" key={total.currency}>
          {([["Gross sales", total.gross], ["Fees", total.fees], ["Net sales", total.net]] as const).map(([label, value]) =>
            <Card key={label}><CardContent>
              <p>{label}</p><p data-wide={money(value, total.currency).length > 11}>{figure(money(value, total.currency))}</p>
            </CardContent></Card>)}
        </div>
      ))}
      <section aria-label="Daily report">
        <div className="daily-strip">
          <span className="daily-state" data-closed={!!report.closedAt}>
            {report.closedAt ? <><CheckCircle2 size={16}/> Closed {new Date(report.closedAt).toUTCString()}</> : "Open"}
          </span>
          <div className="daily-controls">
            <Button variant="outline" onClick={() => download(report, slug)}><Download />Download CSV</Button>
            {!report.closedAt && result?.canClose && confirmation !== day &&
              <Button disabled={closing} onClick={() => setConfirmation(day)}><LockKeyhole />{closing ? "Closing…" : "Close sales"}</Button>}
          </div>
        </div>
        <div className="work-card daily-transactions day-entries">
          {confirmation === day && !report.closedAt &&
            <div className="daily-confirm" role="group" aria-label="Confirm daily close">
              <div><strong>Close sales for {business} on {new Date(day+"T00:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"})}?</strong>
                <p>Closing is final. Late payments count on the next open day.</p></div>
              <div className="daily-controls">
                <Button variant="outline" onClick={() => setConfirmation("")}>Cancel</Button>
                <Button onClick={closeDay}>Close sales</Button>
              </div>
            </div>}
          <div className="daily-heading">
            <h2>Transactions</h2>
            <div className="work-counts">
              {(["paid","unpaid","pending","failed","review"] as const).map(status => {
                const count = report.rows.filter(row => row.status === status).length;
                return count ? <span key={status} data-status={status}>{count} {status === "paid" ? (count === 1 ? "receipt" : "receipts") : status}</span> : null;
              })}
            </div>
          </div>
          {!report.rows.length ? <p className="daily-empty">No sales recorded for this date.</p> :
            <table>
              <thead><tr><th>Invoice</th><th>Time (GMT)</th><th>Method</th><th>Status</th><th>Amount</th></tr></thead>
              {Array.from(groups).slice(0,limit).map(([ref, rows]) => (
                <tbody key={ref}>
                  {rows.map((row, index) => {
                    const time = new Date(row.time).toISOString().slice(11,16);
                    return <tr key={row.id}>
                      {index === 0 && <th scope="rowgroup" rowSpan={rows.length}>
                        <strong>{row.title || titles.get(ref) || row.method}</strong>
                        <small title={ref}>{ref.length > 16 ? "Ref " + ref.slice(-8) : ref}</small>
                        <span className="daily-mobile">{row.method}</span>
                      </th>}
                      <td className="daily-meta">{time}</td><td className="daily-meta">{row.method}</td>
                      <td className="day-status"><span className="daily-badge" data-status={row.status}>
                        {row.status === "paid" ? "Received" : row.status === "unpaid" ? "Still due" : row.status}
                      </span><time className="daily-mobile">{time} GMT</time></td>
                      <td className="day-amount">{figure(money(decimal(row.amount, row.decimals), row.currency))}</td>
                    </tr>;
                  })}
                </tbody>
              ))}
            </table>}
          {groups.size > limit && <Button variant="outline" onClick={()=>setLimit(limit+15)}>Show more</Button>}
          {!!report.rows.length && <p className="daily-note">Totals include partial payments.</p>}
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
