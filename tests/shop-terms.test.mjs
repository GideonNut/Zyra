import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { localPostgres } from "../scripts/migration/local.mjs";
import { createShop } from "../scripts/sandbox/shop.mjs";
import { dayOf } from "../src/lib/merchant/report.ts";

test("variant stock, invoice terms and receipts through close", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const codes = new Map();
  const shop = await createShop(pool, (k, v) => codes.set(k, v));
  const { token, session } = await shop.login({
    slug: "accra",
    code: codes.get("accra-owner"),
  });
  const run = (command, key = randomUUID()) =>
    shop.run(token, session, { command, key });
  const base = {
    action: "product",
    name: "Tea",
    sku: "T",
    category: "Drinks",
    priceMinor: "1000",
    minimum: "3",
    opening: "8",
  };
  await run(base);
  const variant = {
    ...base,
    category: undefined,
    name: "Tea large",
    sku: "TL",
    parentSku: "T",
    variant: "Large",
  };
  const result = await run(variant);
  const large = (data) => data.products.find((p) => p.sku === "TL");
  assert.equal(large(result).category, "Drinks");
  assert.equal(large(result).quantity, 8);
  assert.equal(large(result).variant, "Large");
  await assert.rejects(run({ ...variant, sku: "TL2" }));
  const invoice = {
    action: "invoice",
    title: "Afternoon tea",
    amountMinor: "2000",
    discountBps: 1000,
    taxBps: 1250,
    method: "cash",
    items: [{ sku: "TL", quantity: "2" }],
    allowPartial: true,
  };
  await assert.rejects(run({ ...invoice, method: "card" }));
  await assert.rejects(run({ ...invoice, amountMinor: "1900" }));
  await assert.rejects(run({ ...invoice, discountBps: 10000 }));
  const discounted = await run({
    action: "invoice",
    title: "Custom order",
    items: [],
    method: "card",
    amountMinor: "1105",
    discountMinor: "100",
    taxBps: 1000,
  });
  const card = discounted.invoices.find(
    (i) => i.id === discounted.createdInvoiceId,
  );
  assert.equal(card.taxMinor, "101");
  assert.equal(card.amount, "11.06");
  assert.equal(card.discountMinor, "100");
  assert.ok(card.checkoutPath);
  await assert.rejects(run({ ...invoice, discountMinor: "100" }));
  await assert.rejects(run({ ...invoice, taxBps: 10001 }));
  const draft = await run(invoice);
  const id = draft.createdInvoiceId;
  const sale = (data) => data.invoices.find((i) => i.id === id);
  assert.equal(sale(draft).remainingMinor, "2025");
  const receipt = {
    action: "record",
    invoiceId: id,
    expectedMinor: "2025",
    amountMinor: "700",
  };
  const key = randomUUID();
  const first = await run(receipt, key);
  assert.equal(sale(first).remainingMinor, "1325");
  assert.equal(sale(first).status, "Unpaid");
  assert.equal(large(first).quantity, 8);
  assert.equal(sale(await run(receipt, key)).receipts.length, 1);
  await assert.rejects(run(receipt));
  const day = dayOf(Date.now());
  const report = () =>
    shop.run(token, session, { command: { action: "read", day } });
  assert.equal((await report()).report.totals[0].gross, "7");
  await run({ action: "close", day });
  const final = { ...receipt, expectedMinor: "1325", amountMinor: "1325" };
  await assert.rejects(run({ ...final, amountMinor: "1326" }));
  const attempts = await Promise.allSettled([run(final), run(final)]);
  assert.equal(attempts.filter((x) => x.status === "fulfilled").length, 1);
  const end = await shop.snapshot(token);
  assert.equal(large(end).quantity, 6);
  assert.equal(sale(end).status, "Paid");
  assert.equal(sale(end).receipts.length, 2);
  assert.equal((await report()).report.totals[0].gross, "7");
  const next = await shop.run(token, session, {
    command: { action: "read", day: dayOf(Date.now() + 86400000) },
  });
  assert.equal(next.report.totals[0].gross, "13.25");
  const momo = await run({ ...invoice, method: "manual_mobile_money" });
  const part = await run({ ...receipt, invoiceId: momo.createdInvoiceId });
  assert.equal(
    part.invoices.find((i) => i.id === momo.createdInvoiceId).remainingMinor,
    "1325",
  );
  const complete = await run({ ...final, invoiceId: momo.createdInvoiceId });
  assert.equal(
    complete.invoices.find((i) => i.id === momo.createdInvoiceId).status,
    "Paid",
  );
  assert.equal(large(complete).quantity, 4);
  const edited = await run({
    action: "editProduct",
    sku: "TL",
    category: "Iced drinks",
    name: "Iced tea",
    minimum: "5",
    priceMinor: "1100",
  });
  assert.equal(large(edited).category, "Iced drinks");
  assert.equal(large(edited).minimum, 5);
});

test("analytics recognize cash by receipt date, discount once and exclude tax from profit", async () => {
  const { summarize } = await import("../src/lib/merchant/analytics.ts");
  const row = {
    amount: "20.25",
    taxMinor: "225",
    discountMinor: "200",
    currency: "GHS",
    createdAt: "2026-03-01",
    paymentMethod: "cash",
    status: "Unpaid",
    remainingMinor: "1325",
    receipts: [{ time: "2026-03-01", amount: "700" }],
    metadata: {
      selectedItems: [{ id: "tea", name: "Tea", quantity: 2, costPrice: 5 }],
    },
  };
  const before = summarize([row], "GHS", "2026-03-01", 1);
  assert.equal(before.outstanding, 1325n);
  assert.equal(before.sales, 700n);
  assert.equal(before.profit, 0n);
  const after = summarize(
    [
      {
        ...row,
        status: "Paid",
        paidAt: "2026-03-02",
        remainingMinor: "0",
        receipts: [...row.receipts, { time: "2026-03-02", amount: "1325" }],
      },
    ],
    "GHS",
    "2026-03-02",
    1,
  );
  assert.equal(after.previous, 700n);
  assert.equal(after.sales, 1325n);
  assert.equal(after.profit, 800n);
});
