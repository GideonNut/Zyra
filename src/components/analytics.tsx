"use client";
import { SelectControl } from "@/design-system/select";
import { useDay, useOption } from "./view-options";
import { useState, useMemo, type ReactNode } from "react";
import { money, summarize } from "@/lib/merchant/analytics";
import type { Invoice } from "@/lib/invoice-filtering";
import { Button } from "./ui/button";
import { Download } from "@/design-system/icons";

export function Analytics({ invoices, fallback }: { invoices: Invoice[]; fallback: ReactNode }) {
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const [end, setEnd] = useDay("ending", today);
  const [period, setPeriod] = useOption("period","7",["14","30"]);
  const days = Number(period);
  const [asset, setAsset] = useOption("asset","GHS",["USDC-Base","USDC-Stellar"]);
  const [metric, setMetric] = useOption("trend","sales",["profit"]);
  const data = useMemo(() => summarize(invoices, asset, end, days),[invoices,asset,end,days]);
  const showProfit = asset === "GHS" && data.costed > 0;
  const key = showProfit && metric === "profit" ? "profit" : "sales";
  const amount = (units: bigint) => money(units, asset);
  const date = (s: string) =>
    new Date(s).toLocaleDateString("en-GB", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  const [hover, setHover] = useState("");
  const focus =
    data.buckets.find((row) => row.day === hover) ?? data.buckets[days - 1];
  const values = data.buckets.map((row) => Number(row[key]));
  const high = Math.max(...values, 0),
    low = Math.min(...values, 0),
    range = high - low || 1;
  const delta = data.previous
    ? (Number(data.sales - data.previous) * 100) / Number(data.previous)
    : null;
  function download() {
    const rows = data.buckets.map((r) => [
      r.day,
      asset,
      amount(r.sales),
      showProfit ? amount(r.profit) : "Unknown",
    ]);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob(
        [
          [["Day (GMT)", "Asset", "Confirmed", "Tracked gross profit"], ...rows]
            .map((row) => row.map((cell) => '"' + cell + '"').join(","))
            .join("\r\n"),
        ],
        { type: "text/csv;charset=utf-8" },
      ),
    );
    link.download = "sales-" + asset + "-" + end + ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
  return (
    <div className="daily insights">
      <div className="daily-heading">
        <div className="work-identity">
          <div>
            <h1>Analytics</h1>
          </div>
        </div>
        <Button variant="outline" disabled={!!fallback} onClick={download}>
          <Download size={17} />
          Export CSV
        </Button>
      </div>
      <div className="insight-filters">
        <label>
          Currency
          <SelectControl
            value={asset}
            onChange={setAsset}
            options={[
              { value: "GHS", label: "Ghana cedi" },
              { value: "USDC-Base", label: "USDC on Base" },
              { value: "USDC-Stellar", label: "USDC on Stellar" },
            ]}
          />
        </label>
        <label>
          Period
          <SelectControl
            value={String(days)}
            onChange={setPeriod}
            options={[7, 14, 30].map((n) => ({
              value: String(n),
              label: n + " days",
            }))}
          />
        </label>
        <label>
          Ending on
          <input
            type="date"
            value={end}
            min="2000-01-01"
            max={today}
            onChange={(e) => {
              if (e.target.value && e.target.validity.valid)
                setEnd(e.target.value);
            }}
          />
        </label>
      </div>
      {fallback ?? <>
      <div className="insight-cards">
        <article className="work-card">
          <span>Confirmed sales</span>
          <strong data-wide={amount(data.sales).length > 11}>{amount(data.sales)}</strong>
          <small>{data.count} {data.count === 1 ? "payment" : "payments"}</small>
        </article>
        <article className="work-card">
          <span>Gross profit</span>
          <strong data-wide={showProfit && amount(data.profit).length > 9}>{showProfit ? amount(data.profit) : "—"}</strong>
          <small>
            {showProfit
              ? data.costed +
                (data.costed === 1 ? " sale" : " sales") +
                " with recorded costs"
              : "No item costs available"}
          </small>
        </article>
        <article className="work-card">
          <span>Outstanding</span>
          <strong data-wide={amount(data.outstanding).length > 9}>{amount(data.outstanding)}</strong>
          <small>Unpaid invoices created in period</small>
        </article>
      </div>
      <section className="work-card">
        <div className="daily-heading">
          <div>
            <h2>{key === "sales" ? "Sales" : "Gross profit"} trend</h2>
            <p className="sub">
              {key === "profit"
                ? "Sales with recorded item costs only"
                : (delta === null
                    ? "No prior sales"
                    : delta.toLocaleString("en", {
                        maximumFractionDigits: 1,
                        signDisplay: "exceptZero",
                      }) + "%") +
                  " over the previous " +
                  days +
                  " days. Previous total " +
                  amount(data.previous)}
            </p>
          </div>
          {showProfit && (
            <div className="daily-controls">
              {(["sales", "profit"] as const).map((k) => (
                <Button
                  key={k}
                  aria-pressed={metric === k}
                  variant={metric === k ? "default" : "outline"}
                  onClick={() => setMetric(k)}
                >
                  {k === "sales" ? "Sales" : "Profit"}
                </Button>
              ))}
            </div>
          )}
        </div>
        {data.count ? (
          <>
            <div className="chart-readout">
              {date(focus.day)}{" "}
              <strong className="ml-2">{amount(focus[key])}</strong>
            </div>
            <div
              className="trend"
              style={{ backgroundPosition: "0 " + 100 * (high / range) + "%" }}
            >
              {data.buckets.map((r, i) => (
                <button
                  key={r.day}
                  type="button"
                  aria-label={date(r.day) + " " + amount(r[key])}
                  onClick={() => setHover(r.day)}
                  onFocus={() => setHover(r.day)}
                  onMouseEnter={() => setHover(r.day)}
                >
                  <span
                    data-loss={values[i] < 0}
                    data-focus={focus.day === r.day}
                    style={{
                      bottom:
                        (100 * (Math.min(0, values[i]) - low)) / range + "%",
                      height:
                        Math.max(1, (100 * Math.abs(values[i])) / range) + "%",
                    }}
                  />
                </button>
              ))}
            </div>
            <div className="daily-heading sub">
              <span>{date(data.buckets[0].day)}</span>
              <span>{date(end)}</span>
            </div>
          </>
        ) : (
          <p className="daily-empty">No confirmed payments in this period.</p>
        )}
      </section>
      <div className="insight-pair">
        <section className="work-card">
          <h2>Payment methods</h2>
          {data.methods.map(([method, total]) => (
            <div className="rank" key={method}>
              <div className="daily-heading">
                <span>{method}</span>
                <strong>{amount(total)}</strong>
              </div>
              <progress value={Number(total)} max={Number(data.sales) || 1} />
            </div>
          ))}
          {!data.count && <p className="daily-empty">No payments recorded.</p>}
        </section>
        <section className="work-card">
          <h2>Top products</h2>
          {data.products.map((p, i) => (
            <div key={i} className="management-row">
              <span>{p.name}</span>
              <strong>
                {p.qty.toLocaleString("en-GH", { maximumFractionDigits: 6 })}{" "}
                sold
              </strong>
            </div>
          ))}
          {!data.products.length && (
            <p className="daily-empty">No itemised sales in this period.</p>
          )}
        </section>
      </div>
      </>}
    </div>
  );
}
