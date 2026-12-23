import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { localPostgres } from "../scripts/migration/local.mjs";
import { createShop } from "../scripts/sandbox/shop.mjs";
import { money, summarize } from "../src/lib/merchant/analytics.ts";

test("reports split currencies and periods, preserve costs and count only confirmed sales", () => {
  const row = {
    paymentMethod: "cash",
    currency: "GHS",
    status: "Paid",
    amount: "17.25",
    createdAt: "2026-04-01T00:00:00Z",
    paidAt: "2026-04-10T23:59:59Z",
  };
  const sales = [
    row,
    { ...row, status: "Unpaid", paidAt: null, createdAt: row.paidAt },
    {
      ...row,
      amount: "12.50",
      metadata: {
        selectedItems: [{ id: "a", name: "Tea", quantity: 2, costPrice: 3 }],
      },
    },
    { ...row, paidAt: "2026-04-03T23:59:59Z" },
    { ...row, paidAt: "2026-04-11T00:00:00Z" },
    {
      ...row,
      currency: "USDC-Stellar",
      amount: "12345678",
      paymentMethod: "crypto",
    },
  ];
  const r = summarize(sales, "GHS", "2026-04-10", 7);
  assert.equal(r.count, 2);
  assert.equal(r.previous, 1725n);
  assert.equal(r.sales, 2975n);
  assert.equal(r.outstanding, 1725n);
  assert.equal(r.profit, 650n);
  assert.equal(r.costed, 1);
  assert.equal(r.products[0].qty, 2);
  assert.equal(r.buckets.at(-1).sales, 2975n);
  assert.equal(
    money(
      summarize(sales, "USDC-Stellar", "2026-04-10", 7).sales,
      "USDC-Stellar",
    ),
    "USDC 1.2345678",
  );
  assert.equal(
    money(900719925474099312n, "GHS"),
    "GH₵9,007,199,254,740,993.12",
  );
});

test("Admin can edit branding while payment defaults and session controls stay owner-only", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const codes = new Map();
  const shop = await createShop(pool, (k, v) => codes.set(k, v));
  const login = (role) => shop.login({ slug: "accra", code: codes.get(role) });
  const owner = await login("accra-owner"),
    other = await login("accra-owner"),
    manager = await login("manager");
  const pref = {
    action: "preferences",
    category: "Retail",
    accent: "plum",
    note: "See you soon",
    method: "base",
  };
  const write = (s, command, key = randomUUID()) =>
    shop.run(s.token, s.session, { key, command });
  await assert.rejects(write(manager, pref), { status: 403 });
  await assert.rejects(write(owner, { ...pref, owner: "fake" }));
  await assert.rejects(write(owner, { ...pref, accent: "url(evil)" }));
  const key = randomUUID();
  await write(owner, pref, key);
  await write(owner, pref, key);
  const saved = await shop.snapshot(owner.token);
  assert.equal(saved.preferences.note, pref.note);
  assert.equal(saved.preferredMethod, "base");
  const staff = await shop.snapshot(manager.token);
  assert.equal(staff.preferences.accent, pref.accent);
  await write(manager, {...pref, note:"Updated"});
  assert.equal(staff.wallets, undefined);
  await assert.rejects(write(manager, { action: "endSessions" }), {
    status: 403,
  });
  await write(owner, { action: "endSessions" });
  await assert.rejects(shop.snapshot(other.token), { status: 401 });
  assert.equal((await shop.snapshot(owner.token)).session, owner.session);
  assert.equal((await shop.snapshot(manager.token)).session, manager.session);
});
