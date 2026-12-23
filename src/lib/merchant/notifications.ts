import type { Invoice } from "../invoice-filtering";
import { money } from "./analytics";

export function invoiceNotices(invoices: Invoice[], today: string) {
  return invoices
    .flatMap((i) => {
      const paid = i.status === "Paid" && i.paidAt;
      const overdue = i.status === "Unpaid" && i.dueDate && i.dueDate < today;
      if (!paid && !overdue) return [];
      const [whole, fraction = ""] = i.amount.split(".");
      const amount = i.currency?.startsWith("USDC-")
        ? money(BigInt(i.amount), i.currency)
        : money(
            BigInt(
              !paid && i.remainingMinor
                ? i.remainingMinor
                : whole + fraction.padEnd(2, "0"),
            ),
            "GHS",
          );
      return [
        {
          id: i.id,
          kind: paid ? "Payment received" : "Overdue",
          date: paid || i.dueDate!,
          amount,
          invoice: i,
        },
      ];
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}
