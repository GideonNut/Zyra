import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { localPostgres } from "../scripts/migration/local.mjs";
import { createShop } from "../scripts/sandbox/shop.mjs";
import { breakdown } from "../src/lib/merchant/profit.ts";
import { summarize } from "../src/lib/merchant/analytics.ts";
import { retired } from "../src/lib/retired-route.ts";

test("discount, tax and fractional line rounding reconcile to the analytics margin", () => {
  const sale = {
    id: "1",
    currency: "GHS",
    status: "Paid",
    amount: "99",
    discountMinor: "1000",
    taxMinor: "900",
    createdAt: "2026-01-02",
    metadata: { selectedItems: [{ price: 100, costPrice: 60, quantity: 1 }] },
  };
  assert.equal(breakdown([sale])[0].items[0].profit, 3000n);
  sale.metadata.selectedItems = Array.from({ length: 3 }, () => ({
    price: 100,
    costPrice: 40.01,
    quantity: 0.5,
  }));
  sale.amount = "150.01";
  sale.discountMinor = "899";
  const [row] = breakdown([sale]);
  assert.equal(row.profit, 8099n);
  assert.equal(
    row.items.reduce((s, line) => s + line.profit, 0n),
    row.profit,
  );
  assert.equal(summarize([sale], "GHS", "2026-01-02", 1).profit, row.profit);
});
test("retired handlers cannot open a data store", () => {
  const r = retired();
  assert.equal(r.status, 410);
  assert.match(r.headers.get("cache-control"), /no-store/);
});
test("overview, keyset pages, export, watch and older partial receipts respect merchant scope", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const codes = new Map(),
    shop = await createShop(pool, (k, v) => codes.set(k, v));
  const login = async (name) => {
    const { token, session } = await shop.login({
      slug: "accra",
      code: codes.get(name),
    });
    return {
      get: () => shop.snapshot(token),
      read: (command) => shop.run(token, session, { command }),
      write: (command, key = randomUUID()) =>
        shop.run(token, session, { command, key }),
    };
  };
  const owner = await login("accra-owner"),
    staff = await login("cashier");
  const old = await staff.write({
    action: "invoice",
    title: "Staff sale",
    method: "cash",
    items: [],
    amountMinor: "1050",
    allowPartial: true,
  });
  const book = (
    await pool.query(
      "select k.id from books k join businesses b on b.id=k.business_id where slug='accra'",
    )
  ).rows[0].id;
  await pool.query(
    `insert into invoices(book_id,asset,reference,title,method,amount)
 select $1,'GHS','zyra_'||replace(gen_random_uuid()::text,'-',''),'Shop '||(i%2),case when i<=23 then 'card' else 'cash' end::zyra.payment_method,1000 from generate_series(1,224) i`,
    [book],
  );
  const view = await owner.get();
  assert.equal(view.invoices.length, 5);
  assert.equal(view.summary.total, 225);
  assert.equal(view.summary.pending, 23);
  const watch = (after) => owner.read({ action: "watch", after });
  assert.equal((await watch(null)).batch.length, 0);
  await pool.query(
    "insert into payment_jobs(queue,key,due) select 'onlineReceipts',reference,now() from invoices where method='card' and book_id=$1",
    [book],
  );
  const refs = new Set();
  let after = null;
  for (let i = 0; i < 3; i++) {
    const state = await watch(after);
    assert.equal(state.revision, view.summary.revision);
    assert.equal(state.batch.length, 10);
    after = state.batch.at(-1).id;
    state.batch.forEach((r) => refs.add(r.reference));
  }
  assert.equal(refs.size, 23);
  assert.equal(
    (await staff.read({ action: "watch", after: null })).batch.length,
    0,
  );
  assert.equal(
    (await staff.read({ action: "ledger", purpose: "export" })).total,
    1,
  );
  await assert.rejects(staff.read({ action: "ledger", purpose: "profit" }));
  for (const [sort, order, purpose] of [
    ["date", "desc", "list"],
    ["customer", "asc", "list"],
    ["amount", "desc", "export"],
  ]) {
    let cursor = null;
    const ids = [];
    do {
      const page = await owner.read({
        action: "ledger",
        purpose,
        sort,
        order,
        cursor,
      });
      assert.ok(page.invoices.length <= (purpose === "list" ? 50 : 200));
      ids.push(...page.invoices.map((row) => row.id));
      cursor = page.next;
    } while (cursor && ids.length <= 225);
    assert.equal(ids.length, 225);
    assert.equal(new Set(ids).size, 225);
  }
  const key = randomUUID(),
    command = {
      action: "record",
      invoiceId: old.createdInvoiceId,
      amountMinor: "300",
      expectedMinor: "1050",
    };
  await staff.write(command, key);
  const partial = await staff.write(command, key);
  assert.equal(partial.focused.remainingMinor, "750");
  const lookup = await owner.read({
    action: "ledger",
    invoiceId: old.createdInvoiceId,
  });
  assert.equal(lookup.invoices[0].remainingMinor, "750");
  assert.equal(lookup.total, 1);
  assert.equal(
    (await staff.read({ action: "ledger", invoiceId: view.invoices[0].id }))
      .total,
    0,
  );
  assert.equal((await owner.get()).summary.lifetime, "300");
  assert.equal((await watch(null)).receipts, 1);
  const inbox = await owner.read({ action: "ledger", purpose: "notifications" });
  assert.equal(inbox.invoices.find(i => i.id === old.createdInvoiceId).receipts[0].amount, "300");
  const day = partial.focused.receipts[0].time.slice(0, 10);
  const {report} = await owner.read({action: "read", day});
  const split = report.rows.filter(row => row.invoiceRef === partial.focused.reference);
  assert.deepEqual(split.map(row => row.status).sort(), ["paid", "unpaid"]);
  const filters = {
    search: "sale",
    customer: "STAFF",
    status: ["partial"],
    paymentMethod: ["cash"],
    from: "2000-01-01T00:00:00.000Z",
    to: null,
    min: "10",
    max: "10.50",
  };
  const page = await owner.read({ action: "ledger", filters });
  assert.equal(page.total, 1);
  assert.equal(page.invoices[0].id, old.createdInvoiceId);
  assert.equal(
    (await owner.read({ action: "ledger", filters: { ...filters, min: "11" } }))
      .total,
    0,
  );
  await staff.write({...command, amountMinor: "750", expectedMinor: "750"});
  const {summary} = await owner.get();
  assert.equal(summary.completed, 1);
  assert.equal(summary.costed, 0);
  assert.equal(summary.profit, null);
  await owner.write({ action: "product", sku: "TEA", name: "Tea", priceMinor: "500", costMinor: "500", opening: "2" });
  const tea = await owner.write({ action: "invoice", method: "cash", title: "Tea", items: [{sku: "TEA", quantity: "1"}], amountMinor: "500" });
  await owner.write({ action: "record", invoiceId: tea.createdInvoiceId });
  const mixed = (await owner.get()).summary;
  assert.equal(mixed.completed, 2);
  assert.equal(mixed.costed, 1);
  assert.equal(mixed.profit, "0");
  assert.equal((await staff.get()).summary.profit, null);
});

test("receipt notices include deposits, retain overdue balances and avoid double counting", async () => {
  const { invoiceNotices } = await import("../src/lib/merchant/notifications.ts");
  const first = { reference: "one", amount: "10000", time: "2026-01-02" };
  const invoice = {
    id: "a", currency: "GHS", status: "Unpaid", amount: "400.00",
    receipts: [first], dueDate: "2026-01-03", remainingMinor: "30000",
  };
  const notices = invoiceNotices([invoice], "2026-01-04");
  assert.deepEqual(notices.map(n => [n.kind, n.amount]), [
    ["Overdue", "GH₵300.00"], ["Payment received", "GH₵100.00"],
  ]);
  const paid = invoiceNotices([{...invoice, status: "Paid", paidAt: "2026-01-04",
    receipts: [first, { reference: "two", amount: "30000", time: "2026-01-04" }],
  }], "2026-01-05");
  assert.equal(new Set(paid.map(n => n.id)).size, 2);
  assert.deepEqual(paid.map(n => n.amount), ["GH₵300.00", "GH₵100.00"]);
});
