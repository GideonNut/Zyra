import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { localPostgres } from "../scripts/migration/local.mjs";
import { createShop } from "../scripts/sandbox/shop.mjs";
import { administer, directoryAction } from "../src/db/admin-overview.ts";
import { transaction } from "../src/db/merchant-session.ts";

test("inventory, invoice deadlines and admin actions stay scoped to one shop", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const codes = new Map();
  const shop = await createShop(pool, (k, v) => codes.set(k, v));
  const login = (role) => shop.login({ slug: "accra", code: codes.get(role) });
  const owner = await login("accra-owner");
  const run = (command, key = randomUUID(), s = owner) =>
    shop.run(s.token, s.session, { key, command });
  await run({
    action: "product",
    sku: "SKU8",
    name: "Beans",
    priceMinor: "500",
  });
  const edit = {
    action: "editProduct",
    sku: "SKU8",
    name: "Fresh beans",
    priceMinor: "600",
    minimum: "12",
  };
  await assert.rejects(run(edit, randomUUID(), await login("cashier")), {
    status: 403,
  });
  const stock = await run(edit);
  assert.equal(stock.products.find((p) => p.sku === "SKU8").minimum, 12);
  const key = randomUUID();
  const cmd = {
    action: "invoice",
    title: "Coffee order",
    amountMinor: "600",
    method: "card",
    items: [],
    dueDate: "2026-03-05",
  };
  const draft = await run(cmd, key);
  const again = await run(cmd, key);
  assert.equal(draft.createdInvoiceId, again.createdInvoiceId);
  assert.equal(
    again.invoices.find((i) => i.id === draft.createdInvoiceId).dueDate,
    cmd.dueDate,
  );
  await assert.rejects(run({ ...cmd, dueDate: "2026-02-31" }));
  const id = (
    await pool.query("select id from zyra.businesses where slug='accra'")
  ).rows[0].id;
  const admin = (action) =>
    transaction(pool, (db) =>
      administer(db, directoryAction.parse({ id, ...action })),
    );
  assert.equal(
    await admin({ action: "profile", name: "New shop", category: "Food" }),
    true,
  );
  assert.equal((await shop.snapshot(owner.token)).name, "New shop");
  const invite = {
    action: "staff",
    email: "cashier8@example.com",
    role: "cashier",
  };
  const staff = (s) =>
    shop.run(
      s.token,
      s.session,
      { key: randomUUID(), command: invite },
      { email: "owner@example.com", emailVerified: true },
    );
  await assert.rejects(staff(await login("manager")), { status: 403 });
  const pending = await staff(owner);
  assert.ok(pending.team.find((m) => m.email === invite.email).expires);
  assert.equal(
    await admin({ action: "cancelInvites", confirmSlug: "accra" }),
    true,
  );
  assert.ok(
    !(await shop.snapshot(owner.token)).team.some(
      (m) => m.email === invite.email,
    ),
  );
  assert.equal(
    await admin({ action: "revokeSessions", confirmSlug: "other" }),
    false,
  );
  await shop.snapshot(owner.token);
  assert.equal(
    await admin({ action: "revokeSessions", confirmSlug: "accra" }),
    true,
  );
  await assert.rejects(shop.snapshot(owner.token), { status: 401 });
  assert.throws(() =>
    directoryAction.parse({
      id,
      action: "profile",
      name: "ABC",
      category: "Food",
      owner: "fake",
    }),
  );
});

import { invoiceNotices } from "../src/lib/merchant/notifications.ts";
test("overdue starts after the due day in Ghana and clears on payment", () => {
  const invoice = {
    id: "a",
    status: "Unpaid",
    dueDate: "2026-05-09",
    amount: "15000000",
    currency: "USDC-Stellar",
  };
  const today = "2026-05-10";
  assert.equal(invoiceNotices([invoice], invoice.dueDate).length, 0);
  assert.equal(invoiceNotices([invoice], today)[0].kind, "Overdue");
  assert.equal(
    invoiceNotices([{ ...invoice, dueDate: null }], today).length,
    0,
  );
  const notices = invoiceNotices(
    [{ ...invoice, status: "Paid", paidAt: today }],
    today,
  );
  assert.equal(notices.length, 1);
  assert.equal(notices[0].kind, "Payment received");
  assert.equal(notices[0].amount, "USDC 1.50");
});
