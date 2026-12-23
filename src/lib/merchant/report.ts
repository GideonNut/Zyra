// Ghana uses UTC throughout the year.
export const dayOf = (time: number | string) => new Date(time).toISOString().slice(0, 10);
export type Entry = {
  id: string; invoiceRef?: string; title?:string; method: string; currency: string; decimals: number; amount: string;
  fee: string | null; time: string; status: "paid" | "pending" | "unpaid" | "failed" | "review";
};
type Summary = { currency: string; gross: string; fees: string | null; net: string | null; count: number };
export type Report = { day: string; closedAt: string | null; rows: Entry[]; totals: Summary[] };

export function decimal(units: string, decimals: number) {
  const text = units.padStart(decimals + 1, "0");
  if (!decimals) return text;
  return (text.slice(0, -decimals) + "." + text.slice(-decimals)).replace(/0+$/, "").replace(/\.$/, "");
}

export function dailyReport(day: string, entries: Entry[], closed: Report[]): Report {
  const saved = closed.find(item => item.day === day);
  if (saved) return saved;
  const dates = new Set(closed.map(r => r.day));
  const counted = new Set(closed.flatMap(r => r.rows.filter(x => x.status === "paid").map(x => x.id)));
  const rows: Entry[] = [];
  const groups = new Map<string, { gross: bigint; fees: bigint | null; count: number }>();
  for (const entry of entries) {
    if (counted.has(entry.id)) continue;
    let date = dayOf(entry.time);
    while (date < day && dates.has(date)) date = dayOf(Date.parse(date) + 86400000);
    if (date !== day) continue;
    if (entry.status !== "paid" && dayOf(entry.time) !== day) continue;
    rows.push(entry);
    if (entry.status !== "paid") continue;
    const { currency, decimals, amount, fee } = entry;
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18 || !/^\d+$/.test(amount) ||
        (fee !== null && (!/^\d+$/.test(fee) || BigInt(fee) > BigInt(amount)))) throw Error("Invalid sale");
    const scale = BigInt(10) ** BigInt(18 - decimals);
    const group = groups.get(currency) ?? { gross: BigInt(0), fees: BigInt(0), count: 0 };
    group.gross += BigInt(amount) * scale;
    group.fees = group.fees === null || fee === null ? null : group.fees + BigInt(fee) * scale;
    group.count++;
    groups.set(currency, group);
  }
  const totals = Array.from(groups, ([currency, { gross, fees, count }]) => ({
    currency, count, gross: decimal(String(gross), 18),
    fees: fees === null ? null : decimal(String(fees), 18),
    net: fees === null ? null : decimal(String(gross - fees), 18),
  }));
  rows.sort((a,b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
  return { day, closedAt: null, totals, rows };
}

export function csv(report: Report) {
  const lines = [
    ["Business date", "Closed (GMT)", "Currency", "Paid sales", "Gross", "Fees", "Net"],
    ...report.totals.map(t => [report.day, report.closedAt || "Open", t.currency, String(t.count), t.gross, t.fees ?? "Unknown", t.net ?? "Unknown"]),
    [], ["Date (GMT)", "Reference", "Method", "Status", "Currency", "Amount", "Fees"],
    ...report.rows.map(r => [r.time, r.id, r.method, r.status, r.currency, decimal(r.amount, r.decimals), r.fee === null ? "Unknown" : decimal(r.fee, r.decimals)]),
  ];
  return lines.map(line => line.map(value => '"' + value.replace(/^[\s]*[=+@-]/, "'$&").replaceAll('"', '""') + '"').join(",")).join("\r\n");
}
