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
import { createShop } from "../scripts/sandbox/shop.mjs";
import { activateStaff } from "../scripts/sandbox/staff.mjs";
import { issueSession } from "../src/db/merchant-session.ts";

test("upgrade preserves members, historic sales, suspensions and invitation terms", async (t) => {
  const { pool, close, apply } = await localPostgres({ baseline: 17 });
  t.after(close);
  const f = fixture();
  for (const args of f.seed) await pool.query(...args);
  for (const role of ["manager", "cashier", "viewer", "inventory"]) {
    const id = randomUUID();
    await pool.query("insert into merchants(id) values($1)", [id]);
    await pool.query(
      "insert into staff(business_id,merchant_id,role,disabled_at) values($1,$2,$3,case when $3='inventory' then now() end)",
      [f.business, id, role],
    );
    await pool.query(
      "insert into staff_invitations(business_id,email,role,token_digest,invited_by,expires_at) values($1,$2,$3,$4,$5,now()+interval '1 day')",
      [f.business, role + "@example.test", role, randomUUID(), f.actor],
    );
    if (role === "cashier") {
      await pool.query(
        "insert into identities(provider,subject,merchant_id,verified_at) values('better-auth','legacy',$1,now())",
        [id],
      );
      await pool.query("select staff_write($1,$2,$3,$4)", [
        id,
        f.slug,
        randomUUID(),
        { ...invoice, items: [] },
      ]);
    }
  }
  const before = (
    await pool.query(
      "select id,token_digest,expires_at from staff_invitations order by id",
    )
  ).rows;
  await apply();
  await apply();
  assert.deepEqual(
    (
      await pool.query(
        "select id,token_digest,expires_at from staff_invitations order by id",
      )
    ).rows,
    before,
  );
  for (const table of ["staff", "staff_invitations"])
    assert.deepEqual(
      (
        await pool.query("select role from " + table + " order by role")
      ).rows.map((r) => r.role),
      ["admin", "inventory", "staff", "viewer"],
    );
  assert.equal(
    (
      await pool.query(
        "select count(*) from staff where disabled_at is not null",
      )
    ).rows[0].count,
    "1",
  );
  const shop = await createShop(pool, undefined, { workflow: randomUUID() });
  const session = await issueSession(
    pool,
    { provider: "better-auth", subject: "legacy" },
    f.slug,
  );
  assert.equal((await shop.snapshot(session.token)).invoices.length, 1);
  await assert.rejects(
    pool.query("update staff_invitations set role='admin' where role='staff'"),
    { code: "23514" },
  );
});

test("Admin manages Staff only and each Staff member can only record their own invoices", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const shop = await createShop(pool, undefined, { workflow: randomUUID() });
  const user = (name) => ({
    id: randomUUID(),
    email: name + "@example.test",
    emailVerified: true,
  });
  const owner = user("owner"),
    admin = user("admin"),
    peer = user("peer"),
    worker = user("staff"),
    second = user("second");
  const slug = "team-demo";
  const ctx = await shop.signup(
    {
      email: owner.email,
      slug,
      name: "Market",
      phone: "0241112222",
      category: "Retail",
      kind: "individual",
    },
    "",
    owner,
  );
  const run = (s, command) =>
    shop.run(s.token, s.session, { key: randomUUID(), command }, s.user);
  const manage = (s, u, role) =>
    run(s, { action: "staff", email: u.email, role });
  async function login(u) {
    await activateStaff(pool, u);
    return {
      ...(await issueSession(
        pool,
        { provider: "better-auth", subject: u.id },
        slug,
      )),
      user: u,
    };
  }
  const boss = { ...ctx, user: owner };
  await manage(boss, admin, "admin");
  const a = await login(admin);
  await manage(boss, peer, "admin");
  const denied = { status: 403 };
  await assert.rejects(manage(a, peer, "remove"), denied);
  await login(peer);
  for (const role of ["staff", "suspend", "remove", "admin", "manager"]) {
    await assert.rejects(manage(a, peer, role), denied);
    await assert.rejects(manage(a, owner, role), denied);
    await assert.rejects(manage(a, admin, role), denied);
  }
  await assert.rejects(manage(a, worker, "admin"), denied);
  await manage(a, worker, "staff");
  await manage(a, second, "staff");
  const w = await login(worker),
    other = await login(second);
  await assert.rejects(manage(w, second, "remove"), denied);
  await run(w, product);
  await run(w, adjust);
  const sale = await run(w, invoice);
  assert.equal(sale.products[0].costPrice, null);
  for (const permission of ["staff.manage", "reports.read", "shifts.close", "sales.return"])
    assert.ok(!sale.permissions.includes(permission));
  assert.equal(sale.invoices[0].createdBy, null);
  assert.equal(sale.invoices.length, 1);
  assert.equal((await shop.snapshot(other.token)).invoices.length, 0);
  await assert.rejects(
    run(other, { action: "record", invoiceId: sale.createdInvoiceId }),
    { code: "42501" },
  );
  await run(w, { action: "record", invoiceId: sale.createdInvoiceId });
  const view = await manage(a, worker, "suspend");
  assert.ok(view.permissions.includes("sales.return"));
  assert.equal(view.verification, undefined);
  assert.equal(view.wallets, undefined);
  assert.equal(view.invoices[0].createdBy, worker.email);
  assert.equal(view.team.find((r) => r.email === worker.email).sales, 1);
  await assert.rejects(shop.snapshot(w.token), { status: 401 });
  await assert.rejects(login(worker), denied);
  await manage(a, worker, "reactivate");
  await assert.rejects(shop.snapshot(w.token), { status: 401 });
  const fresh = await login(worker);
  await manage(a, worker, "remove");
  await assert.rejects(shop.snapshot(fresh.token), { status: 401 });
  assert.equal((await shop.snapshot(boss.token)).invoices[0].status, "Paid");
  const later = user("later");
  await manage(a, later, "staff");
  await manage(boss, admin, "remove");
  await assert.rejects(login(later), denied);
  await assert.rejects(shop.snapshot(a.token), { status: 401 });
  assert.equal((await shop.snapshot(other.token)).role, "staff");
  await manage(boss, second, "admin");
  await assert.rejects(shop.snapshot(other.token), { status: 401 });
  const promoted = await login(second);
  assert.equal((await shop.snapshot(promoted.token)).role, "admin");
  await manage(boss, second, "staff");
  await assert.rejects(shop.snapshot(promoted.token), { status: 401 });
  const demoted = await login(second);
  assert.deepEqual((await shop.snapshot(demoted.token)).invoices, []);
});
