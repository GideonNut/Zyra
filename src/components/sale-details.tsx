"use client";
import { useState, type ReactNode } from "react";
import { PaymentCheck } from "@/design-system/feedback";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Mail, MessageSquare, Download } from "@/design-system/icons";
import { money } from "@/lib/merchant/analytics";
import { pesewas, cedi } from "./invoice-terms";
import type { Invoice } from "@/lib/invoice-filtering";

const date = (s: string) =>
  new Date(s).toLocaleDateString("en-GB", {
    timeZone: "Africa/Accra",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
type Props = {
  invoice: Invoice;
  business: string;
  accent?: string;
  note?: string;
  children?: ReactNode;
  busy: boolean;
  error?: string;
  record?: (fields: Record<string, string>) => Promise<boolean>;
};

export function SaleDetails({
  invoice: i,
  business,
  accent,
  note,
  children,
  busy,
  error,
  record,
}: Props) {
  const [message, setMessage] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const asset = i.currency || "GHS";
  const paid = i.status === "Paid";
  const total = asset === "GHS" ? pesewas(i.amount) : BigInt(i.amount);
  const left = BigInt(i.remainingMinor ?? (paid ? "0" : total));
  const discount = BigInt(i.discountMinor || 0),
    tax = BigInt(i.taxMinor || 0);
  const amount = pesewas(input);
  const part = !paid && left < total;
  const ref = i.reference || i.id;
  const customer = i.metadata?.customer_name || i.customerName;
  const phone = i.metadata?.phone_number || i.customerPhone;
  const method =
    i.paymentMethod === "cash"
      ? "Cash"
      : i.paymentMethod === "card"
        ? "Card"
        : i.paymentMethod === "crypto"
          ? asset
          : i.checkoutPath
            ? "MoMo"
            : "Manual MoMo";
  const rows: string[][] = (i.metadata?.selectedItems || []).map((l) => [
    l.name + " × " + l.quantity,
    cedi(BigInt(Math.round(l.price * 100 * l.quantity))),
  ]);
  if (discount || tax) rows.push(["Subtotal", cedi(total + discount - tax)]);
  if (discount) rows.push(["Discount", "−" + cedi(discount)]);
  if (tax) rows.push(["Tax", cedi(tax)]);
  rows.push(["Invoice total", money(total, asset)]);
  if (part)
    rows.push(
      ["Paid", money(total - left, asset)],
      ["Balance due", money(left, asset)],
    );
  const info = [
    ["Issued", date(i.createdAt)],
    ["Payment method", method],
  ];
  if (i.dueDate) info.push(["Due date", date(i.dueDate)]);
  if (customer) info.push(["Customer", customer]);
  if (phone) info.push(["Phone", phone]);
  if (i.paidAt && !i.allowPartial) info.push(["Paid on", date(i.paidAt)]);
  const history = i.allowPartial
    ? (i.receipts || []).map((r) => [date(r.time), cedi(BigInt(r.amount))])
    : [];
  const link =
    i.checkoutPath && /^\/checkout\/[\w-]+$/.test(i.checkoutPath)
      ? location.origin + i.checkoutPath
      : "";
  const reminder =
    "Hello, " +
    money(left, asset) +
    " is outstanding for " +
    i.title +
    " from " +
    business +
    "." +
    (i.dueDate ? " Due " + date(i.dueDate) + "." : "") +
    (link ? "\n" + link : "");
  async function download() {
    setFailed(false);
    setSaving(true);
    try {
      const { default: jsPDF } = await import("jspdf");
      const pdf = new jsPDF();
      const color =
        accent === "green"
          ? "#067554"
          : accent === "plum"
            ? "#783cb8"
            : "#233fff";
      const plain = (s: string) =>
        s.replaceAll("GH₵", "GHS ").replaceAll("−", "-");
      let y = 21;
      function line(label: string, value = "", size = 11, bold = false) {
        pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size);
        const lines = pdf.splitTextToSize(plain(label), value ? 104 : 170);
        for (const [n, l] of lines.entries()) {
          if (y > 275) {
            pdf.addPage();
            y = 21;
          }
          pdf.text(l, 20, y);
          if (!n && value) pdf.text(plain(value), 190, y, { align: "right" });
          y += size * 0.5 + 1;
        }
        y += 3;
      }
      pdf.setTextColor(color);
      line(business, "", 21, true);
      pdf.setTextColor("#191e30");
      line(paid ? "Receipt" : "Invoice", "Test payment", 13, true);
      line(ref, "", 9);
      line(i.title, "", 14, true);
      if (i.description) line(i.description);
      for (const [a, b] of info) {
        if (b.length > 26) line(a + "  " + b);
        else line(a, b);
      }
      pdf.setDrawColor("#dde1ea").line(20, y, 190, y);
      y += 10;
      rows.forEach(([a, b], n) => line(a, b, 11, n === rows.length - 1));
      if (history.length) {
        line("Payments", "", 12, true);
        for (const [a, b] of history) line(a, b);
      }
      if (!paid && link) {
        pdf.setTextColor(color);
        line(link, "", 9);
      }
      if (note) line(note);
      pdf.save(
        (paid ? "Receipt-" : "Invoice-") +
          ref.replace(/[^a-zA-Z0-9_-]/g, "") +
          ".pdf",
      );
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="sale-sheet" data-accent={accent}>
      <section className="sale-paper">
        <div className="sale-head">
          <strong>{business}</strong>
          <span data-paid={paid}>
            {paid && <PaymentCheck size={15} />}
            {paid ? "Paid" : part ? "Part paid" : "Unpaid"}
          </span>
        </div>
        <h3>{i.title}</h3>
        {i.description && <p>{i.description}</p>}
        <div className="bill-math">
          {rows.map(([a, b], n) =>
            n === rows.length - 1 ? (
              <strong key={n}>
                {a}
                <span>{b}</span>
              </strong>
            ) : (
              <div key={n}>
                {a}
                <span>{b}</span>
              </div>
            ),
          )}
        </div>
        {history.length > 0 && (
          <details className="sale-info">
            <summary>Payment history</summary>
            {history.map(([a, b], n) => (
              <div key={n}>
                {a}
                <span>{b}</span>
              </div>
            ))}
          </details>
        )}
        <div className="sale-info">
          {info.map(([a, b]) => (
            <div key={a}>
              {a}
              <span>{b}</span>
            </div>
          ))}
          <small>{ref}</small>
        </div>
      </section>
      {!paid && record && !i.checkoutPath && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || (i.allowPartial && (!amount || amount > left))) return;
            await record(
              i.allowPartial
                ? { amountMinor: String(amount), expectedMinor: String(left) }
                : {},
            );
          }}
        >
          {i.allowPartial && (
            <>
              <label>
                Amount received (GHS)
                <Input
                  required
                  inputMode="decimal"
                  value={input}
                  placeholder="0.00"
                  onChange={(e) => setInput(e.target.value)}
                />
              </label>
              {input &&
                (!amount || amount > left ? (
                  <p role="alert">
                    Enter an amount above zero up to {cedi(left)}.
                  </p>
                ) : (
                  <div className="sale-balance">
                    Balance after payment<strong>{cedi(left - amount)}</strong>
                  </div>
                ))}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <Button
            className="w-full"
            disabled={busy || !!(i.allowPartial && (!amount || amount > left))}
          >
            {busy ? "Recording…" : <>Record {i.paymentMethod === "cash" ? "cash" : "MoMo"} payment
              {(!i.allowPartial || (amount > 0 && amount <= left)) && ` ${cedi(i.allowPartial ? amount : left)}`}</>}
          </Button>
        </form>
      )}
      {children}
      <div className="term-buttons">
        <Button variant="outline" disabled={saving} onClick={download}>
          <Download size={17} />
          {paid ? "Receipt PDF" : "Invoice PDF"}
        </Button>
        {!paid && record && (
          <Button
            variant="outline"
            aria-expanded={message !== null}
            onClick={() => setMessage(message === null ? reminder : null)}
          >
            <MessageSquare />
            Reminder
          </Button>
        )}
      </div>
      {failed && <p role="alert">Couldn’t download the PDF. Try again.</p>}
      {!paid && message !== null && (
        <section className="reminder-compose">
          <label>
            Payment reminder
            <textarea
              autoFocus
              rows={5}
              maxLength={1200}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          <div className="term-buttons">
            <Button
              variant="outline"
              disabled={!message.trim()}
              onClick={() =>
                window.open(
                  "https://wa.me/?text=" + encodeURIComponent(message),
                  "_blank",
                  "noopener,noreferrer",
                )
              }
            >
              <MessageSquare />
              WhatsApp
            </Button>
            <Button
              variant="outline"
              disabled={!message.trim()}
              onClick={() => {
                location.href =
                  "mailto:?subject=" +
                  encodeURIComponent("Payment reminder from " + business) +
                  "&body=" +
                  encodeURIComponent(message);
              }}
            >
              <Mail />
              Email
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
