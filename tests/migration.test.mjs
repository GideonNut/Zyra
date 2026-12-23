import assert from "node:assert/strict";
import test from "node:test";
import { synthetic } from "../scripts/migration/synthetic.mjs";
import { plan, units } from "../scripts/migration/normalize.mjs";
import { localPostgres } from "../scripts/migration/local.mjs";
import { importSnapshot } from "../scripts/migration/import.mjs";

const change = (fn) => {
  const input = synthetic();
  fn(input.documents);
  return input;
};
test("refuses any destination except an internally created disposable pool", async () => {
  await assert.rejects(importSnapshot({}, synthetic()), /Disposable/);
});
test("exact amounts reject rounding, unsafe numbers, negative values and exponents", () => {
  assert.equal(units("9007199254740993.01", 2), 900719925474099301n);
  for (const bad of ["1.001", "1e5", "-1", "NaN", 5.25, "01", "1".repeat(78)])
    assert.throws(() => units(bad, 2));
});
test("test-only contract rejects unknown or private fields and unsupported documents", () => {
  assert.throws(
    () => plan({ ...synthetic(), environment: "live" }),
    /test rehearsal/,
  );
  assert.throws(
    () => plan(change((d) => (d["merchantSessions/demo"] = {}))),
    /Unknown source/,
  );
  assert.throws(
    () =>
      plan(
        change(
          (d) =>
            (d[
              "stellarTestnetMerchantWallets/demo-owner:demo-shop"
            ].privateKey = "forbidden"),
        ),
      ),
    /Unsupported fields/,
  );
  assert.throws(
    () =>
      plan(
        change(
          (d) =>
            (d["stellarTestnetMerchantWallets/demo-owner:demo-shop"].ready =
              false),
        ),
      ),
    /Unsupported fields/,
  );
});
test("ownership, amount, payment mirror, and recovery evidence must agree", () => {
  for (const [fn, error] of [
    [(d) => (d["companyOwnership/demo-shop"].instance = "old"), /Unverified/],
    [(d) => (d["companyInvoices/card"].owner = "demo-person"), /Unverified/],
    [(d) => (d["companyInvoices/cash"].amount = "12.51"), /Line mismatch/],
    [(d) => (d["paystackAttempts/card"].amount = "4999"), /Unmatched/],
    [(d) => (d["cryptoInvoices/mirror"].receiver = "other"), /Conflicting/],
    [(d) => (d["cctpTestnet/stellar-1"].mint = "other"), /Mint mismatch/],
    [(d) => (d["cctpTestnet/stellar-2"].cursor = 10), /recovery cursor/],
    [
      (d) => (d["stellarPaymentLinks/stellar-2"].receiver = "wrong"),
      /Receiver mismatch/,
    ],
  ])
    assert.throws(() => plan(change(fn)), error);
});
test("synthetic snapshot on disposable PostgreSQL", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const q = async (text) => (await pool.query(text)).rows;
  const empty = async () =>
    assert.equal(
      (
        await q(`select
 (select count(*) from merchants)+(select count(*) from payments)+(select count(*) from postings)+
 (select count(*) from import_map)+(select count(*) from stock_movements) total`)
      )[0].total,
      "0",
    );
  const input = synthetic();
  await t.test(
    "preview executes the entire transaction and rolls back",
    async () => {
      const report = await importSnapshot(pool, input, { dryRun: true });
      assert.equal(report.mode, "preview");
      assert.equal(report.confirmed, 6);
      await empty();
    },
  );
  await t.test(
    "bad day total after sale and journal inserts rolls everything back",
    async () => {
      await assert.rejects(
        importSnapshot(
          pool,
          change(
            (d) =>
              (d[
                "merchantReports/demo-owner:demo-shop/days/2026-01-02"
              ].gross.GHS = "99"),
          ),
        ),
        /Closed totals mismatch/,
      );
      await empty();
    },
  );
  await t.test(
    "a balanced but incomplete close cannot silently omit a sale",
    async () => {
      await assert.rejects(
        importSnapshot(
          pool,
          change((d) => {
            const report =
              d["merchantReports/demo-owner:demo-shop/days/2026-01-02"];
            report.references.shift();
            report.gross.GHS = "7500";
          }),
        ),
        /Missing daily member/,
      );
      await empty();
    },
  );
  await t.test(
    "duplicate provider transaction is rejected without partial writes",
    async () => {
      await assert.rejects(
        importSnapshot(
          pool,
          change((d) => (d["mobileMoneyInvoices/person"].providerTx = "ps-1")),
        ),
        (e) =>
          e.cause?.code === "23505" &&
          e.cause.constraint === "provider_transaction",
      );
      await empty();
    },
  );
  await t.test(
    "unmatched ownership and pending job records cannot disappear silently",
    async () => {
      await assert.rejects(
        importSnapshot(
          pool,
          change((d) => (d["cctpTestnet/orphan"] = d["cctpTestnet/stellar-2"])),
        ),
        /Unmapped/,
      );
      await empty();
    },
  );
  await t.test(
    "concurrent rehearsals commit exactly once and deduplicate mirror invoices",
    async () => {
      const pair = await Promise.all([
        importSnapshot(pool, input),
        importSnapshot(pool, input),
      ]);
      assert.deepEqual(pair.map((x) => x.mode).sort(), [
        "committed",
        "unchanged",
      ]);
      const report = pair.find((x) => x.mode === "committed");
      assert.deepEqual(report.gross, {
        GHS: "9475",
        USDC_BASE: "2000000",
        USDC_STELLAR: "12500000",
      });
      assert.equal(report.documents, 21);
      assert.equal(report.attempts, 8);
      assert.equal((await q("select count(*) n from sales"))[0].n, "6");
      assert.equal((await q("select count(*) n from journals"))[0].n, "6");
      assert.equal(
        (await q("select count(*) n from closed_payments"))[0].n,
        "5",
      );
      assert.equal(
        (
          await q(
            "select count(*) n from import_map where source_path not like '@%'",
          )
        )[0].n,
        "21",
      );
    },
  );
  await t.test(
    "sales, profit inputs, historical dates, stock and nonwithdrawable funds reconcile",
    async () => {
      assert.deepEqual(
        await q("select on_hand::float8 as qty from inventory_balances"),
        [{ qty: 3.25 }],
      );
      assert.deepEqual(
        await q(
          "select sum(quantity*unit_cost)::int as cost,sum(line_total)::int as gross from invoice_items",
        ),
        [{ cost: 1800, gross: 3750 }],
      );
      assert.equal(
        (
          await q(
            "select count(*) n from stock_movements where reason='sale' and created_at='2026-01-02T11:20:00Z'",
          )
        )[0].n,
        "2",
      );
      assert.equal(
        (
          await q(
            "select count(*) n from merchant_balances where available+reserved+pending<>0",
          )
        )[0].n,
        "0",
      );
      assert.deepEqual(
        await q(
          "select b.personal,sum(p.amount)::int gross,sum(p.fee)::int fee from payments p join books k on k.id=p.book_id join businesses b on b.id=k.business_id where p.state='confirmed' and p.asset='GHS' group by b.personal order by b.personal",
        ),
        [
          { personal: false, gross: 8750, fee: 100 },
          { personal: true, gross: 725, fee: 25 },
        ],
      );
    },
  );
  await t.test(
    "preserves verified aliases, KYC scope, settlement evidence and worker recovery state",
    async () => {
      assert.equal(
        (
          await q(
            "select count(distinct merchant_id) n from identities where subject in ('demo-alias','demo-owner')",
          )
        )[0].n,
        "1",
      );
      assert.deepEqual(await q("select environment,decision from kyc_events"), [
        { environment: "test", decision: "approved" },
      ]);
      assert.deepEqual(
        await q("select mint_hash from settlements where not pending"),
        [{ mint_hash: "mint-1" }],
      );
      assert.deepEqual(
        await q("select cursor from settlements where pending"),
        [{ cursor: { startBlock: 80, cursor: 95, attempt: "try-1" } }],
      );
      assert.equal(
        (await q("select count(*) n from payments where state='pending'"))[0].n,
        "2",
      );
      assert.equal(
        (
          await q(
            "select count(*) n from invoice_registry where paid_tx='recorded'",
          )
        )[0].n,
        "1",
      );
    },
  );
  await t.test(
    "canonical reruns skip cleanly and changed input or target blocks replay",
    async () => {
      const reordered = {
        ...input,
        documents: Object.fromEntries(
          Object.entries(input.documents).reverse(),
        ),
      };
      assert.equal((await importSnapshot(pool, reordered)).inserted, 0);
      await assert.rejects(
        importSnapshot(
          pool,
          change((d) => (d["brands/demo-shop"].name = "edited")),
        ),
        /Changed snapshot/,
      );
      await pool.query("update products set name='changed'");
      await assert.rejects(importSnapshot(pool, input), /target drift/);
    },
  );
});
