import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { localPostgres } from "../scripts/migration/local.mjs";
import { createShop } from "../scripts/sandbox/shop.mjs";
import { product, adjust, invoice } from "../scripts/migration/fixture-3e.mjs";
import { csv, dayOf } from "../src/lib/merchant/report.ts";

test("shop refuses external pools", async () =>
  assert.rejects(createShop({}), /Disposable/));
test("dashboard through close, including retries and late receipts", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const codes = new Map();
  const shop = await createShop(pool, (name, code) => codes.set(name, code));
  const { token, session } = await shop.login({
    slug: "accra",
    code: codes.get("accra-owner"),
  });
  const run = (body) => shop.run(token, session, body);
  const snapshot = (day) =>
    day ? run({ command: { action: "read", day } }) : shop.snapshot(token);
  const write = (command, key = randomUUID()) => run({ command, key });
  await assert.rejects(
    run({ command: product, key: randomUUID(), owner: "other" }),
  );
  await write(product);
  await write(adjust);
  const draft = await write(invoice);
  assert.equal(draft.approved, false);
  assert.equal(draft.invoices[0].status, "Unpaid");
  const record = { action: "record", invoiceId: draft.invoices[0].id };
  const key = randomUUID();
  assert.equal((await snapshot()).products[0].quantity, 1.5);
  await Promise.all([write(record, key), write(record, key)]);
  const pending = await run({
    command: { action: "startKyc", previous: null },
  });
  await shop.review({
    code: codes.get("kyc-reviewer"),
    sessionId: pending.verification.id,
    eventId: randomUUID(),
    decision: "approved",
  });

  const paid = await snapshot();
  assert.equal(paid.products[0].quantity, 0);
  assert.equal(paid.invoices[0].status, "Paid");
  assert.equal(paid.invoices[0].metadata.original_amount, 18.75);
  const day = dayOf(paid.invoices[0].paidAt);
  const momo = { ...invoice, method: "manual_mobile_money" };
  const second = await write(momo);
  const confirm = { action: "record", invoiceId: second.invoices[0].id };
  await assert.rejects(write(confirm));
  assert.equal((await snapshot()).invoices[0].status, "Unpaid");
  await write(adjust);
  await write(confirm);
  const report = await snapshot(day);
  assert.equal(report.report.totals[0].gross, "37.5");
  assert.match(csv(report.report), /Manual MoMo/);
  const closed = await write({ action: "close", day });
  assert.ok(closed.report.closedAt);
  assert.deepEqual(closed.history, [day]);
  const late = await write({ ...invoice, items: [], amountMinor: "101" });
  await write({ action: "record", invoiceId: late.invoices[0].id });
  assert.deepEqual(await snapshot(day), closed);
  const tomorrow = dayOf(Date.parse(day) + 86400000);
  assert.equal((await snapshot(tomorrow)).report.totals[0].gross, "1.01");
  const { rows } = await pool.query(
    "select count(*)::int n,sum(delta)::text balance from zyra.postings group by journal_id",
  );
  assert.equal(rows.length, 3);
  for (const row of rows) assert.deepEqual(row, { n: 2, balance: "0" });
});
