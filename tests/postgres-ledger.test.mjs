import { reviewRelations } from "./postgres-relations.mjs";
import { testOperations } from "./postgres-operations.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { moveFunds, postJournal } from "../src/db/ledger.ts";
import { localPostgres } from "../scripts/migration/local.mjs";
test("Zyra migrations on disposable PostgreSQL", async (t) => {
  const { pool, db, close, apply } = await localPostgres();
  t.after(close);
  await apply();
  const q = (s, ...params) => pool.query(s, params).then((r) => r.rows);
  const insert = async (s, ...p) => (await q(s + " returning id", ...p))[0].id;
  const owner = await insert("insert into merchants default values");
  const biz = await insert(
    "insert into businesses(slug,name,owner_id,owner_verified_at) values ('demo','Demo',$1,now())",
    owner,
  );
  const book = await insert(
    "insert into books(business_id,environment) values ($1,'test')",
    biz,
  );
  const live = await insert(
    "insert into books(business_id,environment) values ($1,'live')",
    biz,
  );
  for (const id of [book, live]) {
    await q(
      "insert into assets values ($1,'GHS',2,'fiat','GHS'),($1,'USDC',7,'stellar','issuer')",
      id,
    );
  }
  const account = (code, kind, b = book, a = "GHS") =>
    insert(
      "insert into ledger_accounts(book_id,asset,code,kind) values ($1,$2,$3,$4)",
      b,
      a,
      code,
      kind,
    );
  const cash = await account("cash", "asset");
  const fee = await account("fee", "expense");
  const sales = await account("sales", "income");
  const other = await account("cash", "asset", live);
  const usdc = await account("wallet", "asset", book, "USDC");
  const invoice = await insert(
    "insert into invoices(book_id,asset,reference,title,method,amount) values ($1,'GHS','inv','Test','card',10000)",
    book,
  );
  const pay = (ref) =>
    insert(
      "insert into payments(book_id,asset,invoice_id,provider,provider_reference,amount,fee,state,confirmed_at) values ($1,'GHS',$2,'paystack:test',$3,10000,200,'confirmed',now())",
      book,
      invoice,
      ref,
    );
  const payment = await pay("ref");
  const post = async (
    lines,
    {
      key = randomUUID(),
      reverse = null,
      source = null,
      count = lines.length,
    } = {},
  ) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      const {
        rows: [{ id }],
      } = await c.query(
        "insert into journals(book_id,asset,event_key,description,line_count,reversal_of,payment_id) values ($1,'GHS',$2,'fixture',$3,$4,$5) returning id",
        [book, key, count, reverse, source],
      );
      for (const [account, amount] of lines)
        await c.query(
          "insert into postings(book_id,asset,journal_id,account_id,delta) values ($1,'GHS',$2,$3,$4)",
          [book, id, account, amount],
        );
      await c.query("commit");
      return id;
    } catch (e) {
      await c.query("rollback");
      throw e;
    } finally {
      c.release();
    }
  };
  const sale = [
    [cash, 9800],
    [fee, 200],
    [sales, -10000],
  ];
  const original = await db.transaction((tx) =>
    postJournal(
      tx,
      {
        bookId: book,
        asset: "GHS",
        paymentId: payment,
        eventKey: "sale",
        description: "Test sale",
      },
      sale.map(([accountId, value]) => ({ accountId, delta: BigInt(value) })),
    ),
  );
  await t.test(
    "payment mismatch and duplicate daily inclusion fail",
    async () => {
      const inv2 = await insert(
        "insert into invoices(book_id,asset,reference,title,method,amount) values ($1,'GHS','inv2','Test','card',11000)",
        book,
      );
      await assert.rejects(
        q(
          "insert into payments(book_id,asset,invoice_id,provider,provider_reference,amount,state,confirmed_at) values ($1,'GHS',$2,'paystack:test','underpaid',100,'confirmed',now())",
          book,
          inv2,
        ),
        { code: "23514" },
      );
      await assert.rejects(
        q("update invoices set amount=1 where id=$1", inv2),
        { code: "23514" },
      );
      const p2 = await insert(
        "insert into payments(book_id,asset,invoice_id,provider,provider_reference,amount,state,confirmed_at) values ($1,'GHS',$2,'paystack:test','two',11000,'confirmed',now())",
        book,
        inv2,
      );
      await assert.rejects(post(sale, { source: p2 }), { code: "23514" });
      // A snapshot and all its confirmed members must commit together.
      const close = (day) =>
        q(
          `
        WITH snapshot AS (
          INSERT INTO daily_closures(book_id,day,closed_at,payment_count)
          VALUES ($1,$2,now(),1) RETURNING book_id,day
        ) INSERT INTO closed_payments(book_id,asset,day,payment_id)
          SELECT book_id,'GHS',day,$3 FROM snapshot`,
          book,
          day,
          payment,
        );
      await close("2026-01-01");
      await assert.rejects(close("2026-01-02"), { code: "23505" });
      await assert.rejects(
        q(
          "insert into closed_payments(book_id,asset,day,payment_id) values ($1,'GHS','2026-01-01',$2)",
          book,
          p2,
        ),
        { code: "23514" },
      );
    },
  );
  const balances = () =>
    q(
      "select code,balance_units from ledger_balances where book_id=$1 and asset='GHS' order by code",
      book,
    );
  await t.test("GHS 100 gross, 2 fee, 98 net", async () => {
    assert.deepEqual(
      (await balances()).map((x) => x.balance_units),
      ["9800", "200", "10000"],
    );
  });
  await t.test("duplicate confirmation and event replay rejected", async () => {
    await assert.rejects(pay("other-ref"), { code: "23505" });
    await assert.rejects(post(sale, { source: payment }), { code: "23505" });
    await assert.rejects(post(sale, { key: "sale" }), { code: "23505" });
  });
  await t.test(
    "unbalanced, empty, fractional and cross-book/asset entries rejected",
    async () => {
      for (const lines of [
        [
          [cash, 2],
          [sales, -1],
        ],
        [],
        [
          [cash, 0.5],
          [sales, -0.5],
        ],
        [
          [cash, "NaN"],
          [sales, -2],
        ],
      ])
        await assert.rejects(post(lines, { count: 2 }), { code: "23514" });
      for (const a of [other, usdc])
        await assert.rejects(
          post([
            [a, 2],
            [sales, -2],
          ]),
          { code: "23503" },
        );
      assert.equal((await q("select count(*) from journals"))[0].count, "1");
    },
  );
  await t.test("posted history cannot be rewritten or extended", async () => {
    await assert.rejects(q("update postings set delta=1"), { code: "23514" });
    await assert.rejects(q("delete from journals"), { code: "23514" });
    await assert.rejects(q("truncate postings cascade"), { code: "23514" });
    const extra = await account("extra", "asset");
    await assert.rejects(
      q(
        "insert into postings values ($1,'GHS',$2,$3,1)",
        book,
        original,
        extra,
      ),
      { code: "23514" },
    );
  });
  await t.test("only one exact reversal restores balances", async () => {
    const undo = sale.map(([a, n]) => [a, -n]);
    await assert.rejects(post(sale, { reverse: original }), { code: "23514" });
    await post(undo, { reverse: original });
    await assert.rejects(post(undo, { reverse: original }), { code: "23505" });
    assert.ok((await balances()).every((x) => x.balance_units === "0"));
  });
  await t.test(
    "concurrent retries post once, beyond JS safe integer range",
    async () => {
      const lines = [
        [cash, "9007199254740993"],
        [sales, "-9007199254740993"],
      ];
      const results = await Promise.allSettled([
        post(lines, { key: "same" }),
        post(lines, { key: "same" }),
      ]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(
        results.find((r) => r.status === "rejected").reason.code,
        "23505",
      );
      assert.equal((await balances())[0].balance_units, "9007199254740993");
    },
  );

  const scope = { bookId: book, asset: "GHS" };
  const move = (action, amount, eventKey = randomUUID()) =>
    db.transaction((tx) =>
      moveFunds(tx, { ...scope, eventKey }, action, amount),
    );
  const totals = async () =>
    (
      await q(
        "select pending,available,reserved from merchant_balances where book_id=$1 and asset='GHS'",
        book,
      )
    )[0];
  await t.test(
    "net collections settle once and simultaneous holds cannot overspend",
    async () => {
      for (const name of ["pending", "available", "reserved"]) {
        await q(
          "insert into ledger_accounts(book_id,asset,code,kind,bucket) values ($1,'GHS',$2,'asset',$2::text::balance_bucket)",
          book,
          name,
        );
      }
      const pending = (
        await q("select id from ledger_accounts where bucket='pending'")
      )[0].id;
      await post([
        [pending, 9800],
        [fee, 200],
        [sales, -10000],
      ]);
      assert.deepEqual(await totals(), {
        pending: "9800",
        available: "0",
        reserved: "0",
      });
      await assert.rejects(move("reserve", 1n));
      await move("settle", 9800n, "settle-1");
      await assert.rejects(move("settle", 9800n, "settle-1"));
      const race = await Promise.allSettled([
        move("reserve", 7000n),
        move("reserve", 7000n),
      ]);
      assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
      const failure = race.find((r) => r.status === "rejected").reason;
      assert.match((failure.cause ?? failure).message, /Insufficient funds/);
      assert.deepEqual(await totals(), {
        pending: "0",
        available: "2800",
        reserved: "7000",
      });
      await move("release", 7000n);
      await assert.rejects(move("release", -1n), RangeError);
      assert.deepEqual(await totals(), {
        pending: "0",
        available: "9800",
        reserved: "0",
      });
      assert.equal(
        (
          await q(
            "select available from merchant_balances where book_id=$1 and asset='GHS'",
            live,
          )
        )[0].available,
        "0",
      );
    },
  );

  await t.test(
    "partial refund requests share one cap and terminal results are protected",
    async () => {
      const refund = (amount) =>
        insert(
          "insert into refunds(book_id,asset,payment_id,amount,request_key) values ($1,'GHS',$2,$3,$4)",
          book,
          payment,
          amount,
          randomUUID(),
        );
      const race = await Promise.allSettled([refund(6000), refund(6000)]);
      assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(
        race.find((r) => r.status === "rejected").reason.code,
        "23514",
      );
      const id = race.find((r) => r.status === "fulfilled").value;
      await q("update refunds set state='cancelled' where id=$1", id);
      await assert.rejects(
        q("update refunds set state='processing' where id=$1", id),
        { code: "23514" },
      );
      const completed = await refund(4000);
      await q(
        "update refunds set state='succeeded',provider_ref='refund-1' where id=$1",
        completed,
      );
      const record = (amount) =>
        db.transaction((tx) =>
          postJournal(
            tx,
            {
              ...scope,
              eventKey: "refund",
              description: "Partial refund",
              refundId: completed,
            },
            [
              { accountId: sales, delta: amount },
              { accountId: cash, delta: -amount },
            ],
          ),
        );
      await assert.rejects(
        record(4001n),
        (error) =>
          error.cause?.code === "23514" &&
          error.cause.message.includes("Outflow must match"),
      );
      await record(4000n);
      await assert.rejects(refund(6001), { code: "23514" });
    },
  );

  await t.test(
    "payout requests require scoped recipients and approval before processing",
    async () => {
      const recipient = await insert(
        "insert into beneficiaries(book_id,rail,token_ref) values ($1,'momo','synthetic')",
        book,
      );
      const request = (b) =>
        insert(
          "insert into payouts(book_id,asset,beneficiary_id,amount,request_key) values ($1,'GHS',$2,1000,'test-request')",
          b,
          recipient,
        );
      await assert.rejects(request(live), { code: "23503" });
      const id = await request(book);
      await assert.rejects(request(book), { code: "23505" });
      await assert.rejects(
        q("update payouts set state='processing' where id=$1", id),
        { code: "23514" },
      );
      await q(
        "update payouts set state='processing',approval_ref='synthetic' where id=$1",
        id,
      );
      await assert.rejects(
        q("update payouts set amount=2000 where id=$1", id),
        { code: "23514" },
      );
    },
  );

  await t.test(
    "statement matching exposes differences and prevents duplicate use",
    async () => {
      const line = (ref, account, delta, b = book) =>
        q(
          "insert into reconciliation_items(book_id,asset,provider,statement_line_ref,delta,journal_id,account_id,occurred_at) values ($1,'GHS','test',$2,$3,$4,$5,now())",
          b,
          ref,
          delta,
          account ? original : null,
          account,
        );
      await assert.rejects(line("foreign", cash, 9800, live), {
        code: "23503",
      });
      await line("1", cash, 9800);
      await line("2", fee, 210);
      await line("3", null, 555);
      await assert.rejects(q("update reconciliation_items set delta=1"), {
        code: "23514",
      });
      await assert.rejects(line("4", cash, 9800), { code: "23505" });
      assert.deepEqual(
        await q(
          "select status,difference from reconciliation_status order by statement_line_ref",
        ),
        [
          { status: "matched", difference: "0" },
          { status: "mismatch", difference: "10" },
          { status: "unmatched", difference: null },
        ],
      );
    },
  );

  await t.test(
    "audit history rejects ordinary edits, deletes and truncation",
    async () => {
      await q(
        "insert into audit_events(business_id,actor,action,subject) values ($1,'fixture','created','demo')",
        biz,
      );
      for (const sql of [
        "update audit_events set actor='changed'",
        "delete from audit_events",
        "truncate audit_events",
      ])
        await assert.rejects(q(sql), { code: "23514" });
    },
  );
  await testOperations(t, {
    q,
    insert,
    book,
    live,
    biz,
    owner,
    db,
    cash,
    sales,
  });
  await reviewRelations(t, { q, insert, book, live, biz, owner });
});
