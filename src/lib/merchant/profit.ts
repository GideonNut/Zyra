import type { Invoice } from "../invoice-filtering";

type Line = NonNullable<
  NonNullable<Invoice["metadata"]>["selectedItems"]
>[number];
const zero = BigInt(0),
  scale = BigInt(1000000);
const round = (value: bigint, denominator: bigint) =>
  (value + denominator / BigInt(2)) / denominator;
const quantity = (line: Line) =>
  BigInt(Math.round(line.quantity * Number(scale)));
const cost = (line: Line) =>
  quantity(line) * BigInt(line.costMinor ?? Math.round(line.costPrice! * 100));

export function cedisMinor(value: string) {
  const [units, fraction = ""] = value.split(".");
  return (
    BigInt(units) * BigInt(100) + BigInt(fraction.padEnd(2, "0").slice(0, 2))
  );
}

export function saleMargin(items: Line[], net: bigint) {
  return (
    net -
    round(
      items.reduce((sum, line) => sum + cost(line), zero),
      scale,
    )
  );
}

// Allocate net revenue proportionally. Round cumulative totals so a split
// pesewa is assigned exactly once, even with fractional quantities.
export function breakdown(invoices: Invoice[]) {
  const sales = invoices.flatMap((invoice) => {
    const lines = invoice.metadata?.selectedItems;
    if (
      invoice.status.toLowerCase() !== "paid" ||
      (invoice.currency ?? "GHS") !== "GHS" ||
      !lines?.length ||
      lines.some((line) => line.costPrice == null)
    )
      return [];
    const net = cedisMinor(invoice.amount) - BigInt(invoice.taxMinor || 0);
    const weights = lines.map(
      (line) =>
        quantity(line) *
        BigInt(line.priceMinor ?? Math.round(line.price * 100)),
    );
    const gross = weights.reduce((a, b) => a + b, zero);
    let accumulated = zero,
      expenses = zero,
      assigned = zero,
      charged = zero;
    const items = lines.map((line, index) => {
      accumulated += weights[index];
      expenses += cost(line);
      const share = gross
        ? round(net * accumulated, gross)
        : index === lines.length - 1
          ? net
          : zero;
      const charge = round(expenses, scale);
      const revenue = share - assigned,
        lineCost = charge - charged;
      assigned = share;
      charged = charge;
      return {
        id: line.id + "-" + index,
        name: line.name,
        quantity: line.quantity,
        revenue,
        cost: lineCost,
        profit: revenue - lineCost,
      };
    });
    return [
      {
        id: invoice.id,
        label: invoice.title || "Sale " + invoice.id,
        createdAt: invoice.createdAt,
        items,
        profit: saleMargin(lines, net),
      },
    ];
  });
  return sales.sort((a, b) => Number(b.profit - a.profit));
}
