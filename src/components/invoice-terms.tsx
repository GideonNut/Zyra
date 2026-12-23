"use client";
import { useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { SelectControl } from "@/design-system/select";
import { Plus, X } from "@/design-system/icons";
import { money } from "@/lib/merchant/analytics";

export function pesewas(value: string) {
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) return BigInt(0);
  const [a, b = ""] = value.split(".");
  return BigInt(a + b.padEnd(2, "0"));
}
export const cedi = (units: bigint) => money(units, "GHS");
const rate = (base: bigint, bps: bigint) =>
  (base * bps + BigInt(5000)) / BigInt(10000);

export function useTerms(subtotal: bigint, manual: boolean) {
  const [discount, setDiscount] = useState<string | null>(null);
  const [kind, setKind] = useState("percent");
  const [tax, setTax] = useState<string | null>(null);
  const [partial, setPartial] = useState(false);
  const off = pesewas(discount || "");
  const basis = pesewas(tax || "");
  const deduction = kind === "percent" ? rate(subtotal, off) : off;
  const net = subtotal - deduction;
  const levy = rate(net, basis);
  const error =
    net + levy >= BigInt("100000000000000")
      ? "Reduce the invoice total below one trillion cedis."
      : discount !== null && discount && !off
        ? "Enter a positive discount."
        : discount && subtotal && net <= 0
          ? "Discount must be less than the subtotal."
          : tax && (!basis || basis > 10000)
            ? "Enter a tax rate above 0 and up to 100%."
            : "";
  const fields = {
    ...(off
      ? kind === "percent"
        ? { discountBps: Number(off) }
        : { discountMinor: String(off) }
      : {}),
    ...(basis ? { taxBps: Number(basis) } : {}),
    ...(manual && partial ? { allowPartial: true } : {}),
  };
  const adjustment = (
    label: string,
    value: string | null,
    set: (v: string | null) => void,
    mode = false,
  ) =>
    value === null ? (
      <Button type="button" variant="outline" onClick={() => set("")}>
        <Plus />
        Add {mode ? "discount" : "tax"}
      </Button>
    ) : (
      <div className="term-line">
        <label>
          {label}
          <Input
            autoFocus
            required
            inputMode="decimal"
            pattern="[0-9]{1,12}([.][0-9]{1,2})?"
            value={value}
            placeholder="0.00"
            onChange={(e) => set(e.target.value)}
          />
        </label>
        {mode && (
          <SelectControl
            aria-label="Discount type"
            value={kind}
            onChange={setKind}
            options={[
              { label: "Percent", value: "percent" },
              { label: "GHS", value: "fixed" },
            ]}
          />
        )}
        <Button
          type="button"
          variant="outline"
          aria-label={"Remove " + label.toLowerCase()}
          onClick={() => set(null)}
        >
          <X />
        </Button>
      </div>
    );
  return {
    fields,
    error,
    controls: (
      <section className="term-editor">
        <div className="term-buttons">
          {adjustment("Discount", discount, setDiscount, true)}
          {adjustment("Tax (%)", tax, setTax)}
        </div>
        {manual && (
          <label className="split-check">
            <input
              type="checkbox"
              checked={partial}
              onChange={(e) => setPartial(e.target.checked)}
            />
            Allow partial payments
          </label>
        )}
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          <div className="bill-math" aria-live="polite">
            {(discount !== null || tax !== null) && (
              <div>
                Subtotal<span>{cedi(subtotal)}</span>
              </div>
            )}
            {discount !== null && (
              <div>
                Discount<span>−{cedi(deduction)}</span>
              </div>
            )}
            {tax !== null && (
              <div>
                {discount === null ? "Tax" : "Tax after discount"}
                <span>{cedi(levy)}</span>
              </div>
            )}
            <strong>
              Total<span>{cedi(net + levy)}</span>
            </strong>
          </div>
        )}
      </section>
    ),
  };
}
