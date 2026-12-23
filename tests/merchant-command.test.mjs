import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { localPostgres } from "../scripts/migration/local.mjs";
import {
  fixture,
  product,
  adjust,
  invoice,
} from "../scripts/migration/fixture-3e.mjs";
import { command, requestBody } from "../src/db/merchant-command.ts";

test("strict inputs exclude extra authority, floats and excessive precision", () => {
  for (const value of [
    { ...adjust, delta: "0" },
    { ...product, priceMinor: 1.2 },
    { ...invoice, amountMinor: "1.25" },
    { ...invoice, method: "card", receiver:"untrusted" },
    { ...invoice, owner: "me" },
    { ...invoice, items: [{ sku: "x", quantity: "0.0000001" }] },
  ])
    assert(!command.safeParse(value).success);
});
test("PostgreSQL merchant lifecycle", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const shop = fixture(),
    other = fixture();
  const q = async (text, ...args) => (await pool.query(text, args)).rows;
  for (const args of [...shop.seed, ...other.seed]) await pool.query(...args);
  const send = async (
    cmd,
    key = randomUUID(),
    owner = shop.owner,
    slug = shop.slug,
  ) => {
    const client = await pool.connect();
    try {
      const data = requestBody.parse({ slug, key, command: cmd });
      await client.query("begin isolation level read committed");
      const { rows } = await client.query(
        "select zyra.merchant_write($1,$2,$3,$4) result",
        [owner, slug, key, data.command],
      );
      await client.query("set constraints all immediate");
      await client.query("commit");
      return rows[0].result;
    } catch (e) {
      await client.query("rollback");
      throw e;
    } finally {
      client.release();
    }
  };
  const count = async (table) =>
    (await q("select count(*)::int n from zyra." + table))[0].n;
  const stock = async () =>
    Number(
      (
        await q(
          "select on_hand from zyra.inventory_balances where book_id=$1",
          shop.book,
        )
      )[0].on_hand,
    );
  const denied = { code: "42501" },
    bad = { code: "23514" },
    duplicate = { code: "23505" };
  const today = new Date().toISOString().slice(0, 10);
  const dayClose = { action: "close", day: today };
  await t.test("deny other owners and provisional businesses", async () => {
    await assert.rejects(send(product, randomUUID(), other.owner), denied);
    await q(
      `update businesses set settings=settings||'{"ownershipReview":true}' where id=$1`,
      other.business,
    );
    await assert.rejects(
      send(product, randomUUID(), other.owner, other.slug),
      denied,
    );
  });
  await t.test("opening stock and conflicting retries", async () => {
    await send(product);
    const key = randomUUID();
    const [a, b] = await Promise.all([send(adjust, key), send(adjust, key)]);
    assert.deepEqual(a, b);
    await assert.rejects(send({ ...adjust, delta: "2" }, key), duplicate);
    assert.equal(await stock(), 1.5);
    await assert.rejects(send({ ...adjust, delta: "-2" }), bad);
  });
  await t.test(
    "validate catalogue prices, items and exact pesewas",
    async () => {
      await assert.rejects(send({ ...invoice, amountMinor: "1800" }), bad);
      await assert.rejects(
        send({ ...invoice, items: [{ sku: "unknown", quantity: "1" }] }),
        bad,
      );
      await assert.rejects(
        send({ ...invoice, items: [{ sku: "A", quantity: "0.001" }] }),
        bad,
      );
      assert.equal(await count("invoices"), 0);
    },
  );
  const a = await send(invoice),
    b = await send(invoice);
  const pay = (id) => ({ action: "record", invoiceId: id });
  await t.test(
    "invoicing before verification does not move stock or funds",
    async () => {
      assert.equal(await stock(), 1.5);
      assert.equal(await count("payments"), 0);
    },
  );
  await t.test("last item competition, rollback and exact retry", async () => {
    const keys = [randomUUID(), randomUUID()],
      ids = [a.invoiceId, b.invoiceId];
    const results = await Promise.allSettled(
      ids.map((id, i) => send(pay(id), keys[i])),
    );
    const win = results.findIndex((r) => r.status === "fulfilled");
    if (win === -1) throw results[0].reason;
    assert.equal(results[1 - win].reason.code, "23514");
    assert.deepEqual(await send(pay(ids[win]), keys[win]), results[win].value);
    await assert.rejects(send(pay(ids[win])), duplicate);
    assert.equal(await stock(), 0);
    for (const name of ["payments", "journals", "sales"])
      assert.equal(await count(name), 1);
    assert.equal(await count("postings"), 2);
    assert.equal((await q("select sum(delta) net from postings"))[0].net, "0");
  });
  const manual = await send({
    ...invoice,
    method: "manual_mobile_money",
    items: [],
    amountMinor: "125",
  });
  await t.test(
    "business restrictions still block manual receipts",
    async () => {
      await pool.query(...shop.decision("declined"));

      const [{ id }] = await q(
        "insert into admin_users(auth_subject,role) values('fixture','compliance') returning id",
      );
      await q(
        "insert into merchant_restrictions(business_id,admin_id,scope,reason) values($1,$2,'payments','review')",
        shop.business,
        id,
      );
      await assert.rejects(send(pay(manual.invoiceId)), denied);
      await q(
        "update merchant_restrictions set lifted_at=now(),lifted_by=$1",
        id,
      );
      await send(pay(manual.invoiceId));
      assert.equal(
        (
          await q(
            "select balance_units from ledger_balances where code='manual_mobile_money'",
          )
        )[0].balance_units,
        "125",
      );
    },
  );
  await t.test(
    "same day closes once with immutable membership and no payout",
    async () => {
      const [x, y] = await Promise.all([send(dayClose), send(dayClose)]);
      assert.deepEqual(x, y);
      assert.equal(x.gross.GHS, "2000");
      assert.equal(x.count, 2);
      assert.equal(await count("closed_payments"), 2);
      assert.equal(await count("daily_closures"), 1);
      assert.equal(await count("payouts"), 0);
      await assert.rejects(send({ action: "close", day: "2099-12-31" }), bad);
    },
  );

  await t.test(
    "missed days can close later and duplicate closes preserve their receipt list",
    async () => {
      const missed = {
        action: "close",
        day: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
      };
      const earlier = await send(missed);
      assert.equal(earlier.count, 0);
      const late = await send({ ...invoice, items: [], amountMinor: "101" });
      await send(pay(late.invoiceId));
      const saved = await send(dayClose);
      assert.equal(saved.gross.GHS, "2000");
      assert.equal(await count("closed_payments"), 2);
      assert.equal(await count("payments"), 3);
    },
  );
  await t.test(
    "an approved merchant cannot settle another business's invoice",
    async () => {
      const open = await send({ ...invoice, items: [], amountMinor: "100" });
      await q(
        `update businesses set settings=settings-'ownershipReview' where id=$1`,
        other.business,
      );
      await pool.query(...other.decision("approved"));
      await assert.rejects(
        send(pay(open.invoiceId), randomUUID(), other.owner, other.slug),
        { code: "P0002" },
      );
      assert.equal(await count("payments"), 3);
    },
  );
  await t.test(
    "independent requests share a shop but close waits for a payment in flight",
    async () => {
      const run = (cmd) => send(cmd, randomUUID(), other.owner, other.slug);
      const [first, second] = await Promise.all([
        run({ ...invoice, items: [], amountMinor: "105" }),
        run({ ...invoice, items: [], amountMinor: "205" }),
      ]);
      const client = await pool.connect();
      let waiting;
      try {
        await client.query("begin");
        await client.query("select zyra.merchant_write($1,$2,$3,$4)", [
          other.owner,
          other.slug,
          randomUUID(),
          pay(first.invoiceId),
        ]);
        waiting = run(dayClose);
        let blocked = false;
        for (let i = 0; i < 100 && !blocked; i++) {
          blocked = (
            await q(
              "select exists(select from pg_locks where locktype='advisory' and classid=3102 and not granted) waiting",
            )
          )[0].waiting;
          if (!blocked) await new Promise((r) => setTimeout(r, 10));
        }
        assert(blocked);
        await client.query("commit");
        assert.equal((await waiting).gross.GHS, "105");
        await run(pay(second.invoiceId));
        assert.equal((await run(dayClose)).gross.GHS, "105");
      } finally {
        await client.query("rollback");
        client.release();
        await waiting;
      }
    },
  );
  await t.test("snapshot membership cannot grow after commit", async () => {
    await assert.rejects(
      q(
        `insert into closed_payments(book_id,day,payment_id,asset)
      select book_id,$1,id,asset from payments p where p.book_id=$2
      and not exists(select from closed_payments m where m.payment_id=p.id)`,
        today,
        shop.book,
      ),
      bad,
    );
  });
});
test("write endpoint is disabled in production, on Vercel and without explicit opt-in", async (t) => {
  const { POST } = await import("../src/app/api/merchant/rehearsal/route.ts");
  const old = { ...process.env };
  t.after(() => {
    for (const k of ["NODE_ENV", "VERCEL", "ZYRA_REHEARSAL_WRITES"])
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
  });
  const request = () =>
    new Request("http://localhost/api/merchant/rehearsal", {
      method: "POST",
      body: "{}",
    });
  process.env.ZYRA_REHEARSAL_WRITES = "1";
  process.env.NODE_ENV = "production";
  assert.equal((await POST(request())).status, 404);
  process.env.NODE_ENV = "development";
  process.env.VERCEL = "1";
  assert.equal((await POST(request())).status, 404);
  delete process.env.VERCEL;
  process.env.ZYRA_REHEARSAL_WRITES = "0";
  assert.equal((await POST(request())).status, 404);
  process.env.ZYRA_REHEARSAL_WRITES = "1";
  assert.equal((await POST(request())).status, 403);
  const invalid = request();
  invalid.headers.set("origin", "http://localhost");
  invalid.headers.set("content-type", "application/json");
  assert.equal((await POST(invalid)).status, 400);
});
