import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { localPostgres } from "../scripts/migration/local.mjs";
import { createShop } from "../scripts/sandbox/shop.mjs";
import { serveShop } from "../scripts/sandbox/http.mjs";
import { Conflict } from "../scripts/sandbox/onboarding.mjs";

const registration = (slug) => ({
  slug,
  code: randomBytes(32).toString("hex"),
  name: "Test coffee",
  category: "Cafe",
  kind: "individual",

  email: "Coffee@example.test",
  phone: "+233 20 000 0011",
});
test("local self-service onboarding and verification", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const codes = new Map();
  const shop = await createShop(pool, (name, code) => codes.set(name, code));
  const reviewer = codes.get("kyc-reviewer");
  const fields = registration("test-coffee");
  const query = async (sql, args = []) => (await pool.query(sql, args)).rows;
  const credentials = { slug: fields.slug, code: fields.code };
  const invalid = { name: "ZodError" };
  const login = () => shop.login(credentials);
  await t.test(
    "invalid fields and caller-supplied authority cannot create a shop",
    async () => {
      for (const input of [
        { name: " " },
        { phone: "abc" },
        { tin: undefined },
        { tin: "GHA-123" },
        { kind: "registered", tin: "noDigits" },
        { kind: "other" },
        { address: "   " },
        { address: "1".repeat(201) },
        { email: "invalid" },
        { slug: "acme" },
        { owner: "x" },
        { approved: true },
        { role: "owner" },
        { settings: { cash: true } },
      ])
        await assert.rejects(shop.signup({ ...fields, ...input }), invalid);
      await assert.rejects(login());
    },
  );
  await t.test(
    "concurrent identical signup creates one verified owner, book and registration",
    async () => {
      await Promise.all([shop.signup(fields), shop.signup(fields)]);
      const rows = await query(
        `select b.name,b.category,b.registration_id,m.contact_email,m.phone,k.environment,u.code
     from businesses b join merchants m on m.id=b.owner_id join books k on k.business_id=b.id join assets u on u.book_id=k.id
     where b.slug=$1`,
        [fields.slug],
      );
      assert.equal(rows.length, 1);
      assert.equal((await query("select * from business_profiles")).length, 0);
      await assert.rejects(
        shop.signup({ ...fields, kind: "registered" }),
        Conflict,
      );
      assert.match(rows[0].registration_id, /^signup:/);
      assert.deepEqual(
        [
          rows[0].name,
          rows[0].category,
          rows[0].contact_email,
          rows[0].phone,
          rows[0].environment,
          rows[0].code,
        ],
        [
          "Test coffee",
          "Cafe",
          "coffee@example.test",
          "+233200000011",
          "test",
          "GHS",
        ],
      );
      await assert.rejects(
        shop.signup({ ...fields, slug: "second-shop" }),
        Conflict,
      );
      await assert.rejects(
        shop.signup({ ...fields, name: "Changed" }),
        Conflict,
      );
    },
  );
  await t.test(
    "handle collision rolls back all records and cannot claim an existing business",
    async () => {
      const counts = async () =>
        query(
          "select (select count(*) from merchants) merchants,(select count(*) from identities) identities,(select count(*) from books) books",
        );
      const before = await counts();
      await assert.rejects(shop.signup(registration("accra")), Conflict);
      assert.deepEqual(await counts(), before);
      const race = await Promise.allSettled([
        shop.signup(registration("same")),
        shop.signup(registration("same")),
      ]);
      assert.equal(race.filter((x) => x.status === "fulfilled").length, 1);
      assert.equal(
        race.find((x) => x.status === "rejected").reason instanceof Conflict,
        true,
      );
      await assert.rejects(shop.login({ ...credentials, slug: "same" }));
    },
  );
  const { token, session } = await login();
  const run = (command, key = randomUUID()) =>
    shop.run(
      token,
      session,
      command.action === "startKyc" ? { command } : { command, key },
    );
  const start = (previous = null) => run({ action: "startKyc", previous });
  const review = (sessionId, decision, eventId = randomUUID()) =>
    shop.review({ code: reviewer, sessionId, decision, eventId });
  const draft = await run({
    action: "invoice",
    title: "Cup",
    amountMinor: "350",
    method: "cash",
    items: [],
  });
  const pay = { action: "record", invoiceId: draft.invoices[0].id };
  const details = { address: "12 Sample Road, Accra", tin: "GHA-123456789-0" };
  let first;
  await t.test(
    "pending KYC resumes across sign-ins and refuses self-approval",
    async () => {
      assert.equal(draft.verification.state, "new");
      assert.equal((await run(pay)).invoices[0].status, "Paid");
      await assert.rejects(start(), invalid);
      const activate = (profile) =>
        run({ action: "startKyc", previous: null, profile });
      await assert.rejects(activate({ ...details, tin: "invalid" }), invalid);
      const [a, b] = await Promise.all([
        activate(details),
        activate({ ...details, tin: "gha1234567890" }),
      ]);
      await assert.rejects(
        activate({ ...details, address: "Different address" }),
        Conflict,
      );
      const [profile] = await query(
        "select p.* from business_profiles p join businesses b on p.business_id=b.id where b.slug=$1",
        [fields.slug],
      );
      assert.equal(profile.kind, "individual");
      assert.equal(profile.tin_suffix, "7890");
      assert.match(profile.encrypted_details, /^v1:/);
      assert.doesNotMatch(
        JSON.stringify(profile),
        /1234567890|123456789-|Sample Road/,
      );

      first = a.verification.id;
      assert.equal(a.verification.state, "pending");
      assert.equal(b.verification.id, first);
      assert.deepEqual(
        (await shop.snapshot((await login()).token)).verification,
        a.verification,
      );
      await assert.rejects(
        shop.run(token, session, { command: { action: "approve" } }),
        invalid,
      );
      await assert.rejects(
        shop.review({
          code: fields.code,
          sessionId: first,
          decision: "approved",
          eventId: randomUUID(),
        }),
        { status: 403 },
      );
      assert.equal((await shop.snapshot(token)).approved, false);
    },
  );
  await t.test(
    "declines, expiry, replay and old decisions cannot unlock payments",
    async () => {
      const key = randomUUID();
      await Promise.all([
        review(first, "declined", key),
        review(first, "declined", key),
      ]);
      await assert.rejects(review(first, "approved", key), Conflict);
      assert.equal((await shop.snapshot(token)).verification.state, "declined");
      assert.equal((await shop.snapshot(token)).approved, false);
      const second = (await start(first)).verification.id;
      assert.notEqual(first, second);
      await assert.rejects(review(first, "approved"), Conflict);
      await review(second, "expired");
      assert.equal((await shop.snapshot(token)).approved, false);
      const third = (await start(second)).verification.id;
      await review(third, "approved");
      assert.equal((await shop.snapshot(token)).approved, true);
      assert.equal((await shop.snapshot(token)).invoices[0].status, "Paid");
      await review(third, "expired");
      await assert.rejects(review(third, "approved"), Conflict);
      assert.equal((await shop.snapshot(token)).approved, false);
      const events = await query(
        "select action,subject from audit_events where business_id=(select id from businesses where slug=$1)",
        [fields.slug],
      );
      assert.equal(
        events.filter((e) => e.action === "sandbox.register").length,
        1,
      );
      assert.equal(
        events.filter((e) => e.action === "sandbox.kyc.started").length,
        3,
      );
      assert.equal(
        events.filter((e) => e.action === "sandbox.kyc.approved").length,
        1,
      );
      assert.ok(!JSON.stringify(events).includes(fields.code));
    },
  );
  await t.test(
    "HTTP signup authenticates, review requires a separate proof, and refresh restores approval",
    async () => {
      const server = createServer((req, res) =>
        serveShop(shop, host, req, res),
      );
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      t.after(() => server.close());
      const host = "127.0.0.1:" + server.address().port;
      const origin = "http://" + host;
      const call = (path, body, cookie = "", context = "") =>
        fetch(origin + "/api/sandbox" + path, {
          method: body ? "POST" : "GET",
          headers: {
            origin,
            cookie,
            "content-type": "application/json",
            "x-shop-session": context,
          },
          body: JSON.stringify(body),
        });
      const input = {
        ...registration("test-http"),
        kind: "registered",
      };
      const response = await call("/signup", input);
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie").split(";")[0];
      const profile = await (await call("", undefined, cookie)).json();
      assert.equal(profile.role, "owner");
      assert.equal(profile.tinSuffix, undefined);
      assert.doesNotMatch(
        JSON.stringify(profile),
        /C000005555|Sample Road|encrypted_details/,
      );
      const pending = await (
        await call(
          "",
          {
            command: {
              action: "startKyc",
              previous: null,
              profile: { ...details, tin: "C000005555" },
            },
          },
          cookie,
          profile.session,
        )
      ).json();
      assert.equal(pending.tinSuffix, "5555");
      const result = {
        sessionId: pending.verification.id,
        eventId: randomUUID(),
        decision: "approved",
      };
      assert.equal(
        (await call("/review", { ...result, code: input.code }, cookie)).status,
        403,
      );
      assert.equal(
        (await call("/review", { ...result, code: reviewer })).status,
        200,
      );
      assert.equal(
        (await (await call("", undefined, cookie)).json()).approved,
        true,
      );
    },
  );
});
