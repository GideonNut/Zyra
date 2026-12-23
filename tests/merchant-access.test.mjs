import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { localPostgres } from "../scripts/migration/local.mjs";
import { createShop } from "../scripts/sandbox/shop.mjs";
import { serveShop } from "../scripts/sandbox/http.mjs";
import { product, adjust, invoice } from "../scripts/migration/fixture-3e.mjs";
import { dayOf } from "../src/lib/merchant/report.ts";
import { digest, withMerchant } from "../src/db/merchant-session.ts";

test("merchant access on disposable PostgreSQL", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const codes = new Map();
  const shop = await createShop(pool, (name, code) => codes.set(name, code));
  const login = async (name, slug = "accra", previous) => {
    const { token, session } = await shop.login(
      { code: codes.get(name), slug },
      previous,
    );
    return {
      token,
      session,
      get: () => shop.snapshot(token),
      run: (command, key = randomUUID()) =>
        shop.run(
          token,
          session,
          ["read", "startKyc"].includes(command.action)
            ? { command }
            : { key, command },
        ),
    };
  };
  const owner = await login("accra-owner");
  const other = await login("kumasi-owner", "kumasi");
  const cashier = await login("cashier");
  const viewer = await login("viewer");
  const inventory = await login("inventory");
  const manager = await login("manager");
  const day = dayOf(Date.now());
  const read = { action: "read", day };
  const start = { action: "startKyc", previous: null };
  async function approve(account) {
    const current = await account.get();
    const pending = await account.run({
      ...start,
      previous: current.verification.id,
    });
    await shop.review({
      code: codes.get("kyc-reviewer"),
      sessionId: pending.verification.id,
      eventId: randomUUID(),
      decision: "approved",
    });
  }
  const closeDay = { action: "close", day };
  const denied = { code: "42501" };
  const query = async (sql, args = []) => (await pool.query(sql, args)).rows;
  await t.test("tax suffix stays scoped to the business owner", async () => {
    assert.equal((await owner.get()).tinSuffix, undefined);
    await query(`insert into business_profiles(business_id,kind,encrypted_details,tin_suffix)
      select id,'individual','v1:' || repeat('A',64),'9876' from businesses where slug='accra'`);
    assert.equal((await owner.get()).tinSuffix, "9876");
    for (const account of [cashier, manager, inventory, viewer, other]) {
      assert.equal((await account.get()).tinSuffix, undefined);
    }
  });
  await t.test(
    "verified identity, owner and membership are required",
    async () => {
      await assert.rejects(shop.snapshot(""), { status: 401 });
      await assert.rejects(shop.login({ slug: "accra", code: "unknown" }), {
        status: 401,
      });
      await assert.rejects(login("accra-owner", "kumasi"), { status: 403 });
      await assert.rejects(login("manager", "kumasi"), { status: 403 });
      await assert.rejects(
        shop.login({ slug: "accra", code: codes.get("viewer"), role: "owner" }),
        { name: "ZodError" },
      );
      assert.equal((await owner.get()).role, "owner");
      assert.equal((await manager.get()).role, "admin");
      const [saved] = await query(
        "select token_digest from merchant_sessions where id=$1",
        [owner.session],
      );
      assert.ok(saved.token_digest === digest(owner.token));
      await query(
        "update businesses set settings=settings || '{\"ownershipReview\":true}'::jsonb where slug='kumasi'",
      );
      await assert.rejects(other.get(), { status: 401 });
      await query(
        "update businesses set settings=settings-'ownershipReview' where slug='kumasi'",
      );
    },
  );
  await t.test(
    "inventory can stock but cannot invoice or read sales",
    async () => {
      await inventory.run(product);
      await inventory.run(adjust);
      await assert.rejects(inventory.run(invoice), denied);
      await assert.rejects(inventory.run(read), { status: 403 });
      await cashier.run(adjust);
      await assert.rejects(viewer.run(product), denied);
      assert.equal((await cashier.get()).products[0].costPrice, null);
      assert.equal((await other.get()).products.length, 0);
      await other.run(product);
      assert.equal((await other.get()).products[0].quantity, 0);
    },
  );
  await t.test(
    "cashier can record without KYC and receipts retain actual actor",
    async () => {
      const row = (await cashier.run(invoice)).invoices[0];
      const record = { action: "record", invoiceId: row.id };
      await assert.rejects(cashier.run(start), { status: 403 });
      await assert.rejects(manager.run(start), { status: 403 });
      await approve(other);

      await assert.rejects(other.run(record), { code: "P0002" });
      assert.equal((await inventory.get()).invoices.length, 0);
      assert.equal((await owner.get()).invoices[0].status, "Unpaid");
      const key = randomUUID();
      await Promise.all([cashier.run(record, key), cashier.run(record, key)]);
      const [audit] = await query(
        "select a.actor=s.merchant_id::text and a.business_id=s.business_id as correct from audit_events a join merchant_sessions s on s.id=$1 where a.id=$2",
        [cashier.session, key],
      );
      assert.equal(audit.correct, true);
      assert.equal((await owner.get()).products[0].quantity, 1.5);
      assert.equal((await other.get()).invoices.length, 0);
      assert.equal((await manager.get()).invoices[0].status, "Paid");
      assert.equal(
        (await cashier.get()).invoices[0].metadata.selectedItems[0].costPrice,
        null,
      );
    },
  );
  await t.test(
    "viewer sees reports only, only managers and owners close today",
    async () => {
      const data = await viewer.get();
      assert.deepEqual([data.products, data.invoices], [[], []]);
      assert.equal((await viewer.run(read)).report.totals[0].gross, "18.75");
      await assert.rejects(viewer.run(closeDay), denied);
      await assert.rejects(viewer.run(invoice), denied);
      await assert.rejects(cashier.run({ ...read, day: "2020-01-01" }), {
        status: 403,
      });
      await assert.rejects(cashier.run(read), {status:403});
      await assert.rejects(cashier.run(closeDay), denied);
      const saved = await manager.run(closeDay);
      assert.ok(saved.report.closedAt);
      assert.deepEqual(saved.history, [day]);
      assert.deepEqual((await viewer.run(read)).history, [day]);
      assert.deepEqual((await other.run(read)).report.rows, []);
    },
  );
  await t.test(
    "one person with different roles switches businesses without stale writes",
    async () => {
      const first = await login("cashier");
      const second = await login("cashier", "kumasi", first.token);
      assert.equal((await second.get()).role, "viewer");
      await assert.rejects(first.get(), { status: 401 });
      await assert.rejects(second.run(invoice), denied);
      await assert.rejects(
        shop.run(second.token, first.session, { command: read }),
        { status: 409 },
      );
      await shop.logout(second.token);
      await assert.rejects(second.get(), { status: 401 });
    },
  );
  await t.test(
    "manual MoMo remains available after a declined verification",
    async () => {
      await manager.run(adjust);
      const draft = await manager.run({
        ...invoice,
        method: "manual_mobile_money",
      });
      const record = { action: "record", invoiceId: draft.invoices[0].id };
      await query(
        `insert into kyc_events(merchant_id,environment,workflow,didit_session,decision,event_key,observed_at)
    select b.owner_id,'test','test-only',b.id::text,'declined',$1,clock_timestamp() from businesses b where slug='accra'`,
        [randomUUID()],
      );
      assert.equal((await manager.get()).approved, false);

      const receipt = await manager.run(record);
      assert.equal(receipt.invoices[0].status, "Paid");
      assert.equal((await viewer.run(read)).report.totals[0].gross, "18.75");
    },
  );
  await t.test(
    "role changes and disabling a membership take effect on the next request",
    async () => {
      await query("update staff set role='viewer' where role='admin'");
      assert.equal((await manager.get()).role, "viewer");
      await assert.rejects(manager.run(adjust), denied);
      await query("update staff set disabled_at=now() where role='inventory'");
      await assert.rejects(inventory.get(), { status: 401 });
      await assert.rejects(inventory.run(adjust), { status: 401 });
      await assert.rejects(login("inventory"), { status: 403 });
      await query("update staff set disabled_at=null where role='inventory'");
      await assert.rejects(inventory.get(), { status: 401 });
      assert.equal((await (await login("inventory")).get()).role, "inventory");
    },
  );
  await t.test(
    "expired sessions and revoked provider identities fail closed",
    async () => {
      await query(
        "update merchant_sessions set created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where id=$1",
        [viewer.session],
      );
      await assert.rejects(viewer.get(), { status: 401 });
      await query(
        "update identities set revoked_at=now() where merchant_id=(select merchant_id from merchant_sessions where id=$1)",
        [other.session],
      );
      await assert.rejects(other.get(), { status: 401 });
      await assert.rejects(login("kumasi-owner", "kumasi"), { status: 403 });
    },
  );
  await t.test(
    "membership is locked for the duration of a protected operation",
    async () => {
      await withMerchant(
        pool,
        cashier.token,
        cashier.session,
        async (_, ctx) => {
          await assert.rejects(
            query(
              "select 1 from staff where merchant_id=$1 and business_id=$2 for update nowait",
              [ctx.actor, ctx.business],
            ),
            { code: "55P03" },
          );
        },
      );
    },
  );
  await t.test(
    "HTTP login, cookie restoration, context check and logout",
    async () => {
      const server = createServer((req, res) =>
        serveShop(shop, host, req, res),
      );
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const host = "127.0.0.1:" + server.address().port;
      const origin = "http://" + host;
      t.after(() => server.close());
      const call = (path, body, cookie = "", headers = {}) =>
        fetch(origin + "/api/sandbox" + path, {
          method: body ? "POST" : "GET",
          headers: {
            origin,
            cookie,
            "content-type": "application/json",
            ...headers,
          },
          body: JSON.stringify(body),
        });
      assert.equal((await call("")).status, 401);
      const body = { code: codes.get("accra-owner"), slug: "accra" };
      assert.equal(
        (await call("/login", body, "", { origin: "https://example.org" }))
          .status,
        403,
      );
      const response = await call("/login", body);
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie");
      assert.ok(
        cookie.includes("HttpOnly") && cookie.includes("SameSite=Strict"),
      );
      const auth = cookie.split(";")[0];
      const result = await call("", undefined, auth);
      assert.equal(result.headers.get("cache-control"), "no-store");
      const access = await result.json();
      assert.equal(access.role, "owner");
      assert.equal((await call("", { command: read }, auth)).status, 409);
      assert.equal(
        (
          await call("", { command: read }, auth, {
            "x-shop-session": access.session,
          })
        ).status,
        200,
      );
      assert.equal((await call("/logout", {}, auth)).status, 200);
      assert.equal((await call("", undefined, auth)).status, 401);
    },
  );
});
