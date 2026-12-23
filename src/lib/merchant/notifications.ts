import type { Invoice } from "../invoice-filtering";
import { money } from "./analytics";
import { cedisMinor } from "./profit";

export function invoiceNotices(invoices: Invoice[], today: string) {
  return invoices.flatMap(invoice => {
    const asset = invoice.currency || "GHS";
    const total = () => asset === "GHS" ? cedisMinor(invoice.amount) : BigInt(invoice.amount);
    const notices = (invoice.receipts ?? []).map(receipt => ({
      id: `${invoice.id}/receipt/${receipt.reference}`,
      kind: "Payment received",
      date: receipt.time,
      amount: money(BigInt(receipt.amount), asset),
      invoice,
    }));
    // Older invoices may only carry a completion timestamp.
    if (!notices.length && invoice.status === "Paid" && invoice.paidAt) {
      notices.push({ id: invoice.id, kind: "Payment received", date: invoice.paidAt,
        amount: money(total(), asset), invoice });
    }
    if (invoice.status === "Unpaid" && invoice.dueDate && invoice.dueDate < today) {
      notices.push({ id: invoice.id + "/overdue", kind: "Overdue", date: invoice.dueDate,
        amount: money(BigInt(invoice.remainingMinor ?? total()), asset), invoice });
    }
    return notices;
  }).sort((a, b) => b.date.localeCompare(a.date));
}
