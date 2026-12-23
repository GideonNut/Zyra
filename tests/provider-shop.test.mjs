import {onlineFixture} from "./online-fixture.mjs";
import { stagingWallets } from "../scripts/sandbox/crossmint.mjs";
import { StrKey } from "@stellar/stellar-sdk";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { localPostgres } from "../scripts/migration/local.mjs";
import { createShop } from "../scripts/sandbox/shop.mjs";
import { serveShop } from "../scripts/sandbox/http.mjs";
import { localAuth } from "../scripts/sandbox/auth.mjs";
import { diditSandbox } from "../scripts/sandbox/didit.mjs";

const remote = process.env.ZYRA_4D_REMOTE === "sandbox";
test("Better Auth OTP, owner registration and Didit sandbox", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  let shop, auth, host, otp;
  const server = createServer((req, res) =>
    serveShop(shop, host, req, res, auth, "http://" + host, "/api/shop"),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  host = "127.0.0.1:" + server.address().port;
  const origin = "http://" + host;
  const email = "coffee@example.test";
  auth = await localAuth(pool, origin, (_, code) => {
    otp = code;
  });
  let session,
    overrides = {},
    creates = 0;
  const config = {
    DIDIT_ENVIRONMENT: "sandbox",
    DIDIT_WORKFLOW_ID: randomUUID(),
    DIDIT_API_KEY: "mock",
  };
  assert.throws(() =>
    diditSandbox({ ...config, DIDIT_ENVIRONMENT: "live" }, origin),
  );
  const provider = remote
    ? diditSandbox(process.env, origin)
    : diditSandbox(config, origin, async (url, opts) => {
        if (opts.method === "POST") {
          creates++;
          const data = JSON.parse(opts.body);
          assert.equal(data.sandbox_scenario, "approve");
          assert.ok(!opts.body.includes(email));
          session = {
            ...data,
            session_id: randomUUID(),
            environment: "sandbox",
            session_kind: "user",
            status: "Not Started",
            session_url: "https://verify.didit.me/example",
          };
          return Response.json({ ...session, url: session.session_url });
        }
        assert.ok(url.endsWith(session.session_id + "/decision/"));
        return Response.json({ ...session, ...overrides });
      });
  const calls = [];
  const keys = [];
  const wallets = stagingWallets(
    { CROSSMINT_STAGING_API_KEY: "mock" },
    async (url, options) => {
      assert.equal(url, "https://staging.crossmint.com/api/2025-06-09/wallets");
      const body = JSON.parse(options.body);
      const { chainType } = body;
      assert.deepEqual(body, {
        chainType,
        owner: "email:" + email,
        config: { recoveryMethods: [{ type: "email", email }] },
      });
      calls.push(chainType);
      keys.push(options.headers["x-idempotency-key"]);
      if (calls.length === 2) return new Response(null, { status: 503 });
      return Response.json(
        {
          ...body,
          type: "smart",
          config: {
            recoveryMethods: [
              {
                type: "email",
                email,
                ...(chainType === "stellar" ? { status: "active" } : {}),
              },
            ],
            adminSigner: { type: "email", email },
            delegatedSigners: [],
          },
          address:
            chainType === "evm"
              ? "0x" + "1".repeat(40)
              : StrKey.encodeContract(Buffer.alloc(32, 1)),
        },
        { status: 201 },
      );
    },
  );
  shop = await createShop(
    pool,
    () => assert.fail("reviewer disabled"),
    provider,
    wallets,
  );
  const jar = new Map();
  async function call(path, body, status = 200, context = "") {
    const response = await fetch(origin + "/api/shop" + path, {
      method: body ? "POST" : "GET",
      headers: {
        origin,
        "content-type": "application/json",
        cookie: [...jar.values()].join("; "),
        "x-shop-session": context,
      },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, status, path + " HTTP " + response.status);
    for (const line of response.headers.getSetCookie()) {
      if (line.startsWith("zyra-shop=")) assert.ok(line.includes("Path=/api/shop;"));
      jar.set(line.split("=")[0], line.split(";")[0]);
    }
    return response.json();
  }
  const fields = {
    email,
    name: "Test Cafe",
    slug: "test-cafe",

    kind: "individual",

    category: "Food",
    phone: "0200000000",
  };
  await call("/signup", fields, 401);
  await call("/review", {}, 403);
  await call("/login", {}, 403);
  await call("/send", { email });
  assert.ok(otp?.length === 6);
  await call("/verify", { email, otp });
  await call("/verify", { email, otp }, 400);
  assert.deepEqual(await call("/resume", {}), { email });
  await call("/signup", { ...fields, email: "other@example.test" }, 403);
  await call("/signup", fields);
  const initial = await call("");
  assert.equal(initial.approved, false);
  const run = (command, status = 200) =>
    call(
      "",
      ["startKyc", "refreshKyc"].includes(command.action)
        ? { command }
        : { command, key: randomUUID() },
      status,
      initial.session,
    );
  const draft = await run({
    action: "invoice",
    title: "Cup",
    amountMinor: "200",
    method: "cash",
    items: [],
  });
  const pay = { action: "record", invoiceId: draft.invoices[0].id };
  assert.equal((await run(pay)).invoices[0].status, "Paid");
  assert.equal(creates, 0);
  assert.equal(
    (await pool.query("select * from business_profiles")).rowCount,
    0,
  );
  assert.equal(calls.length, 0);
  const settle = !remote && await onlineFixture(t,pool,run);
  await run({ action: "startKyc", previous: null }, 400);
  const pending = await run({
    action: "startKyc",
    previous: null,
    profile: { address: "Test Drive, Accra", tin: "GHA-123456789-0" },
  });
  assert.equal(pending.verification.state, "pending");
  assert.ok(pending.verificationUrl.startsWith("https://verify.didit.me/"));
  const resumed = await run({
    action: "startKyc",
    previous: pending.verification.id,
  });
  assert.equal(resumed.verification.id, pending.verification.id);
  assert.equal((await call("?status=Approved")).approved, false);
  const refresh = { action: "refreshKyc" };
  if (!remote) {
    assert.equal(creates, 1);
    await run({ ...refresh, status: "approved" }, 400);
    const valid = {
      status: "Approved",
      id_verifications: [{ status: "Approved" }],
    };
    for (const mismatch of [
      { environment: "live" },
      { workflow_id: randomUUID() },
      { session_kind: "business" },
      { vendor_data: "other" },
      { session_id: randomUUID() },
    ]) {
      overrides = { ...valid, ...mismatch };
      await run(refresh, 503);
      assert.equal((await call("")).approved, false);
    }
    overrides = { status: "Approved" };
    assert.equal((await run(refresh)).approved, false);
    overrides = { status: "Declined" };
    assert.equal((await run(refresh)).verification.state, "declined");
    overrides = {};
    const next = await run({
      action: "startKyc",
      previous: pending.verification.id,
    });
    assert.notEqual(next.verification.id, pending.verification.id);
    assert.equal(calls.length, 0);
    overrides = valid;
    assert.equal((await run(refresh)).walletSetup, "failed");
    assert.equal((await run(refresh)).walletSetup, "ready");
    assert.equal((await run(refresh)).walletSetup, "ready");
    assert.deepEqual(calls, ["evm", "stellar", "stellar"]);
    assert.equal(keys[1], keys[2]);
    assert.notEqual(keys[1], keys[0]);
    await settle();
    overrides = { status: "Expired" };
    assert.equal((await run(refresh)).walletSetup, undefined);
    assert.equal((await call("")).approved, false);
  }
  const saved = new Map(jar);
  jar.delete("zyra-shop");
  await call("", undefined, 401);
  jar.set("zyra-shop", saved.get("zyra-shop"));
  const onlyShop = jar.get("zyra-shop");
  jar.clear();
  jar.set("zyra-shop", onlyShop);
  await call("", undefined, 401);
  for (const entry of saved) jar.set(...entry);
  await call("/logout", {});
  jar.clear();
  for (const entry of saved) jar.set(...entry);
  await call("", undefined, 401);
  jar.clear();
  await call("/send", { email });
  await call("/verify", { email, otp });
  assert.equal((await call("/resume", {})).registered, true);
  assert.equal((await call("")).name, fields.name);
  const rows = await pool.query("select count(*) from zyra.businesses");
  assert.equal(rows.rows[0].count, "1");
});

test("staging accepts any valid email and rejects unexpected wallet control", async () => {
  assert.equal(stagingWallets({}), null);
  const email = "test@example.test";
  let data;
  const create = stagingWallets(
    { CROSSMINT_STAGING_API_KEY: "fake" },
    async () => Response.json(data),
  );
  const signer = { type: "email", email };
  const config = { recoveryMethods: [signer], adminSigner: signer };
  const valid = {
    type: "smart",
    owner: "email:" + email,
    chainType: "evm",
    config,
    address: "0x" + "2".repeat(40),
  };
  await assert.rejects(create("shop", "invalid", "evm"), {
    status: 403,
  });
  data = valid;
  assert.equal(await create("shop", email, "evm"), valid.address);
  for (const override of [
    { owner: "other" },
    { address: "invalid" },
    { chainType: "stellar" },
    { config: { ...config, delegatedSigners: [{ type: "api-key" }] } },
    { config: { ...config, adminSigner: { type: "api-key" } } },
    {
      config: {
        ...config,
        recoveryMethods: [
          { ...signer, chains: { "base-sepolia": { status: "pending" } } },
        ],
      },
    },
  ]) {
    data = { ...valid, ...override };
    await assert.rejects(
      create("shop", email, "evm"),
      /Unexpected staging wallet/,
    );
  }
});
