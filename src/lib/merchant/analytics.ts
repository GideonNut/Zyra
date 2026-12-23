import type { Invoice } from "../invoice-filtering";

export const dayMs = 86400000;
export function money(units: bigint, asset: string) {
  const digits = asset === "GHS" ? 2 : asset === "USDC-Base" ? 6 : 7;
  const value = (units < BigInt(0) ? -units : units)
    .toString()
    .padStart(digits + 1, "0");
  const fraction = value.slice(-digits).replace(/0+$/, "").padEnd(2, "0");
  return (
    (units < BigInt(0) ? "−" : "") +
    (asset === "GHS" ? "GH₵" : "USDC ") +
    BigInt(value.slice(0, -digits)).toLocaleString("en-GH") +
    "." +
    fraction
  );
}
export function summarize(
  invoices: Invoice[],
  asset: string,
  end: string,
  days: number,
) {
  const until = Date.parse(end) + dayMs,
    start = until - days * dayMs;
  const buckets = Array.from({ length: days }, (_, i) => ({
    day: new Date(start + i * dayMs).toISOString().slice(0, 10),
    sales: BigInt(0),
    profit: BigInt(0),
  }));
  let sales = BigInt(0),
    previous = BigInt(0),
    profit = BigInt(0),
    count = 0,
    outstanding = BigInt(0),
    costed = 0;
  const methods = new Map<string, bigint>(),
    products = new Map<string, { name: string; qty: number }>();
  for (const invoice of invoices) {
    if ((invoice.currency || "GHS") !== asset) continue;
    const paid = invoice.status.toLowerCase() === "paid";
    const stamp = Date.parse((paid && invoice.paidAt) || invoice.createdAt);
    const amount =
      asset === "GHS"
        ? BigInt(Math.round(Number(invoice.amount) * 100))
        : BigInt(invoice.amount);
    const method =
      invoice.paymentMethod === "mobile_money"
        ? invoice.checkoutPath
          ? "MoMo"
          : "Manual MoMo"
        : invoice.paymentMethod === "crypto"
          ? "USDC"
          : invoice.paymentMethod === "card"
            ? "Card"
            : "Cash";
    // Attribute each payment to its receipt date. Cost and inventory belong
    // to the sale only once, when the final payment clears.
    const payments = invoice.receipts?.length
      ? invoice.receipts
      : paid
        ? [
            {
              time: invoice.paidAt || invoice.createdAt,
              amount: String(amount),
            },
          ]
        : [];
    for (const row of payments) {
      const time = Date.parse(row.time);
      if (
        !Number.isFinite(time) ||
        time >= until ||
        time < start - days * dayMs
      )
        continue;
      const units = BigInt(row.amount);
      if (time < start) {
        previous += units;
        continue;
      }
      sales += units;
      count++;
      buckets[Math.floor((time - start) / dayMs)].sales += units;
      methods.set(method, (methods.get(method) ?? BigInt(0)) + units);
    }
    if (!Number.isFinite(stamp) || stamp < start || stamp >= until) continue;
    if (!paid) {
      if (invoice.status.toLowerCase() === "unpaid")
        outstanding += BigInt(invoice.remainingMinor ?? amount);
      continue;
    }
    const bucket = buckets[Math.floor((stamp - start) / dayMs)];
    const items = invoice.metadata?.selectedItems ?? [];
    for (const item of items) {
      const row = products.get(item.id) ?? { name: item.name, qty: 0 };
      row.qty += Number(item.quantity);
      products.set(item.id, row);
    }
    if (
      asset === "GHS" &&
      items.length &&
      items.every((item) => item.costPrice != null)
    ) {
      const margin =
        amount -
        BigInt(invoice.taxMinor || 0) -
        BigInt(
          Math.round(
            items.reduce(
              (sum, item) =>
                sum + Number(item.quantity) * Math.round(item.costPrice! * 100),
              0,
            ),
          ),
        );
      profit += margin;
      bucket.profit += margin;
      costed++;
    }
  }
  return {
    buckets,
    sales,
    previous,
    profit,
    count,
    outstanding,
    costed,
    methods: [...methods].sort((a, b) => Number(b[1] - a[1])),
    products: [...products.values()].sort((a, b) => b.qty - a.qty).slice(0, 5),
  };
}
