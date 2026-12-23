// Read-only. Only aggregate counts leave this process.
import assert from "node:assert/strict";
import { branch } from "./branch.mjs";
import { reader } from "./firestore-read.mjs";
import {
  snapshot,
  inventory,
  receipts,
  compare,
} from "../../src/db/rehearsal.ts";
import { dailyReport, dayOf } from "../../src/lib/merchant/report.ts";

async function run() {
  await branch({ configureReads: true });
  process.env.ZYRA_REHEARSAL_READS = "1";
  const db = await reader();
  const [brands, rows, bindings] = await Promise.all([
    db.read("brands", ["slug", "registrationId", "inventory.items"]),
    db.read("companyInvoices", [
      "companySlug",
      "amount",
      "currency",
      "paymentMethod",
      "paid_at",
      "reference",
    ]),
    db.read("companyOwnership", ["instance", "owner"]),
  ]);
  const admin = { admin: true };
  const data = await snapshot("paintbus", admin);
  assert(data);
  const items = brands.find((b) => b.slug === "paintbus").inventory.items;
  const source = rows.filter((r) => r.companySlug === "paintbus");
  const invoices = receipts("paintbus", source, data);
  const products = inventory(items, data);
  assert.equal(products.length, 24);
  assert.equal(invoices.length, 26);
  const days = new Set(invoices.map((x) => dayOf(x.paid_at)));
  const entries = data.receipts.map((r) => ({
    id: r.reference,
    time: new Date(r.paid).toISOString(),
    amount: r.units,
    method: "cash",
    currency: "GHS",
    decimals: 2,
    fee: "0",
    status: "paid",
  }));
  const closed = [];
  for (const day of [...days].sort()) {
    const report = dailyReport(day, entries, closed);
    const original = source.filter((r) => dayOf(r.paid_at) === day);
    assert.equal(report.rows.length, original.length);
    assert.equal(
      Number(report.totals[0].gross),
      original.reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0) /
        100,
    );
    closed.push({ ...report, closedAt: new Date().toISOString() });
  }
  console.log(
    "Matched cash receipts, products, sales days",
    invoices.length,
    products.length,
    days.size,
  );
  for (const binding of bindings) {
    assert(
      brands.some(
        (b) => b.slug === binding.id && b.registrationId === binding.instance,
      ),
    );
    const actor = { owner: binding.owner };
    const verified = await snapshot(binding.id, actor);
    assert(verified);
    receipts(
      binding.id,
      rows.filter((x) => x.companySlug === binding.id),
      verified,
    );
    inventory(
      brands.find((b) => b.slug === binding.id).inventory?.items ?? [],
      verified,
    );
    assert.equal(await snapshot("paintbus", actor), null);
    assert.equal(
      await snapshot(bindings.find((b) => b.id !== binding.id).id, actor),
      null,
    );
  }
  console.log("Verified merchant scopes", bindings.length);
  const changed = [...source, source[0]];
  assert.equal(
    await compare("paintbus", admin, changed, (d) =>
      receipts("paintbus", changed, d),
    ),
    changed,
  );
  const drift = items.map((p, i) =>
    i ? p : { ...p, quantity: Number(p.quantity) + 1 },
  );
  assert.equal(
    await compare("paintbus", admin, drift, (d) => inventory(drift, d)),
    drift,
  );
  process.env.ZYRA_REHEARSAL_READS = "0";
  assert.equal(await snapshot("paintbus", admin), null);
  console.log("Fallback and flag rollback passed");
}
run().catch((e) => {
  console.error(
    "Rehearsal stopped",
    e.code,
    e.name,
    e.stack
      ?.split("\n")
      .filter(
        (l) =>
          l.startsWith("    at ") &&
          l.includes("/workspace/Zyra/") &&
          !l.includes("node_modules"),
      )
      .slice(0, 4),
  );
  process.exitCode = 1;
});
