import test from "node:test";
import assert from "node:assert/strict";
import { adaptLegacy } from "../scripts/migration/legacy.mjs";
import { legacyFixture } from "../scripts/migration/legacy-fixture.mjs";
import { localPostgres } from "../scripts/migration/local.mjs";
import { importSnapshot } from "../scripts/migration/import.mjs";

const bound = () => legacyFixture({ verified: true });
test("six unverified brands and all sales are excluded, even with an editable receiver", () => {
  const d = legacyFixture();
  d.brands[0].payment = { receiver: "0x" + "1".repeat(40) };
  const { snapshot, exceptions } = adaptLegacy(d);
  assert.equal(snapshot, null);
  assert.equal(
    exceptions.filter((x) => x.reason === "missing_ownership").length,
    32,
  );
  assert.equal(exceptions.length, 45);
  assert.ok(exceptions.some((x) => x.reason === "payment_owner_review"));
  assert.ok(exceptions.some((x) => x.reason === "demo_excluded"));
});
test("different creation nanoseconds, profile conflicts and ambiguous slugs keep the whole scope out", () => {
  for (const edit of [
    (d) => (d.brands[0].created = "2026-01-01T00:00:00.123456788Z"),
    (d) => (d.merchantProfiles[0].slug = "other"),
    (d) => (d.companyInvoices[0].paid_at = "2025-12-30T00:00:00Z"),
    (d) => (d.brands[1].slug = d.brands[0].slug),
    (d) => (d.companyOwnership[0].verifiedAt = "2025-12-01T00:00:00Z"),
    (d) => (d.companyInvoices[0].merchantOwner = "0x" + "2".repeat(40)),
    (d) => (d.companyInvoices[1].reference = d.companyInvoices[0].reference),
    (d) => (d.companyInvoices[1].metadata.selectedItems[0].id = "absent"),
    (d) => (d.companyInvoices[0].metadata.selectedItems[0].quantity = 0.25),
    (d) => (d.brands[0].inventory.items[0].quantity = -1),
  ]) {
    const d = bound();
    edit(d);
    const result = adaptLegacy(d);
    assert.equal(result.snapshot, null);
    assert.equal(
      result.exceptions.filter((e) => e.source.startsWith("companyInvoices/"))
        .length,
      26,
    );
  }
});
test("one blocked store does not suppress an independent verified company", () => {
  const d = bound();
  const owner = "0x" + "3".repeat(40),
    slug = d.brands[1].slug;
  d.brands[1].registrationId = "signup:new";
  d.companyOwnership.push({
    owner,
    id: slug,
    instance: "signup:new",
    verifiedAt: d.companyOwnership[0].verifiedAt,
  });
  d.merchantProfiles.push({ id: owner, name: "Other", slug });
  d.companyInvoices[0].amount = "99";
  const { snapshot } = adaptLegacy(d);
  assert.equal(Object.keys(snapshot.documents).length, 3);
  assert.equal(snapshot.documents["brands/" + slug].sourceId, "brand0");
});
test("MoMo requires verified personal scope, test domain, provider evidence and consistent units", () => {
  const d = legacyFixture();
  const id = "0x" + "2".repeat(40);
  const row = d.mobileMoneyInvoices[0];
  row.merchantOwner = id;
  d.merchantProfiles = [
    { id, name: "Person", verifiedAt: "2026-01-01T00:00:00Z" },
  ];
  row.domain = "test";
  assert.equal(adaptLegacy(d).snapshot, null);
  row.metadata.original_amount = 2;
  assert.equal(
    adaptLegacy(d).snapshot.documents["mobileMoneyInvoices/momo"].amount,
    "200",
  );
  row.domain = "live";
  assert.equal(adaptLegacy(d).snapshot, null);
  row.domain = "test";
  delete row.metadata.paystack_transaction_id;
  assert.equal(adaptLegacy(d).snapshot, null);
});
test("adapter only emits allowed fields and keeps actual zero cost distinct from missing", () => {
  const d = bound();
  d.brands[0].payment = { secret: "private-value" };
  d.companyInvoices[0].customer = { email: "private-value" };
  d.brands[0].inventory.items[0].costPrice = 0;
  const result = adaptLegacy(d);
  assert.doesNotMatch(JSON.stringify(result), /private-value/);
  const lines =
    result.snapshot.documents["companyInvoices/doc-0"].selectedItems;
  assert.equal(lines[0].costPrice, "0");
  assert.equal(lines[1].costPrice, undefined);
});
test("PostgreSQL replay preserves quantities, unknown costs, dates, provenance and exact totals", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const { snapshot, exceptions } = adaptLegacy(bound());
  assert.equal(exceptions.length, 18);
  assert.equal(
    (await importSnapshot(pool, snapshot, { dryRun: true })).mode,
    "preview",
  );
  const rows = async (sql) => (await pool.query(sql)).rows;
  assert.equal((await rows("select count(*) n from invoices"))[0].n, "0");
  const post = await importSnapshot(pool, snapshot);
  assert.equal(post.confirmed, 26);
  assert.equal(post.gross.GHS, "333650");
  assert.equal((await importSnapshot(pool, snapshot)).inserted, 0);
  const stocks = await rows(
    "select details->>'legacyItemId' as id,on_hand,p.sku,cost from products p join inventory_balances v on v.product_id=p.id",
  );
  assert.equal(stocks.length, 24);
  assert.equal(stocks.filter((x) => x.sku === null).length, 24);
  assert.equal(stocks.filter((x) => x.cost === null).length, 9);
  for (const x of stocks)
    assert.equal(Number(x.on_hand), Number(x.id.split("-")[1]) + 0.25);
  assert.deepEqual(
    await rows(
      "select count(*)::int lines,count(distinct invoice_id)::int invoices,count(*) filter(where unit_cost is null)::int unknown from invoice_items",
    ),
    [{ lines: 30, invoices: 13, unknown: 15 }],
  );
  assert.equal(
    (
      await rows(
        "select count(*) n from sales where created_at='2026-03-01T12:00:00Z'",
      )
    )[0].n,
    "26",
  );
  assert.equal(
    (
      await rows(
        "select count(*) n from import_map where source_path='brands/original'",
      )
    )[0].n,
    "1",
  );
  assert.equal((await rows("select count(*) n from businesses"))[0].n, "1");
  assert.equal((await rows("select count(*) n from journals"))[0].n, "26");
});

test("registration instance takes precedence over commit time and historical line names survive", () => {
  const d = bound();
  d.brands[0].registrationId = d.companyOwnership[0].instance =
    "signup:fixture";
  d.brands[0].createdAt = d.companyOwnership[0].verifiedAt =
    "2026-01-01T00:00:00Z";
  d.companyInvoices[0].metadata.selectedItems[0].name = "Old product name";
  const result = adaptLegacy(d);
  assert.equal(
    result.snapshot.documents["companyInvoices/doc-0"].selectedItems[0].name,
    "Old product name",
  );
});
test("two different invoice references cannot reuse a provider receipt", () => {
  const d = legacyFixture();
  const row = d.mobileMoneyInvoices[0];
  row.domain = "test";
  row.metadata.original_amount = 2;
  row.merchantOwner = "0x" + "2".repeat(40);
  d.merchantProfiles = [
    { id: row.merchantOwner, name: "Demo", verifiedAt: "2026-01-01T00:00:00Z" },
  ];
  d.mobileMoneyInvoices.push({ ...row, id: "duplicate", reference: "another" });
  const result = adaptLegacy(d);
  assert.equal(result.snapshot, null);
  assert.equal(
    result.exceptions.filter((x) => x.reason === "provider_reconciliation")
      .length,
    2,
  );
});
