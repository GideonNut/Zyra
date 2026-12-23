import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { createThirdwebClient } from "thirdweb";
import { generateAccount } from "thirdweb/wallets";
import { fixture } from "../scripts/migration/fixture-3e.mjs";
import { localPostgres } from "../scripts/migration/local.mjs";
import { legacyLink } from "../scripts/sandbox/legacy-link.mjs";
import { enableHosted } from "../scripts/sandbox/runtime.mjs";
import { localAuth } from "../scripts/sandbox/auth.mjs";
import { createShop } from "../scripts/sandbox/shop.mjs";
import { overviewQuery } from "../src/db/admin-overview.ts";
import { withMerchant } from "../src/db/merchant-session.ts";
import { GET, POST } from "../src/app/api/shop/[[...action]]/route.ts";

const env = {
  BETTER_AUTH_URL: "https://shop.example.test",
  BETTER_AUTH_SECRET: randomBytes(48).toString("hex"),
  ZYRA_PROFILE_KEY: randomBytes(32).toString("hex"),
};
const request = new Request(env.BETTER_AUTH_URL + "/api/shop");
test("Next.js endpoint fails closed without configuration and declines test backdoors", async () => {
  const signedOut = await GET(request);
  assert.equal(signedOut.status, 401);
  assert.equal(signedOut.headers.get("cache-control"), "private, no-store");
  const sessionRequest = new Request(request.url,{headers:{cookie:"zyra-shop="+randomBytes(32).toString("hex")}});
  assert.equal((await GET(sessionRequest)).status, 503);
  for (const action of ["review", "login"]) {
    const res = await POST(
      new Request(request.url + "/" + action, { method: "POST" }),
    );
    assert.equal(res.status, 404);
  }
  await assert.rejects(
    enableHosted(
      {
        query: async () => ({
          rows: [{ branch: "wrong", db: "neondb", initialized: true }],
        }),
      },
      env,
    ),
    /Unexpected Neon/,
  );
  await assert.rejects(
    enableHosted({}, { ...env, BETTER_AUTH_URL: "http://shop.example.test" }),
    /secure deployment/,
  );
});
test("only a signed one-time claim can connect the verified user to both imported shops", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const config = {
    secret: env.BETTER_AUTH_SECRET,
    origin: env.BETTER_AUTH_URL,
    workflow: randomUUID(),
  };
  const link = legacyLink(pool, config);
  const account = await generateAccount({
    client: createThirdwebClient({ clientId: "test-only" }),
  });
  const owner = account.address.toLowerCase();
  const user = {
    id: randomUUID(),
    email: "owner@example.test",
    emailVerified: true,
  };
  const f = fixture({ slug: "rice-shop" });
  for (const [q, params] of f.seed)
    await pool.query(
      q,
      params.map((x) => (x === f.owner ? owner : x)),
    );
  await pool.query("insert into zyra.import_map values($1,'merchants',$2,$3)", [
    "merchantProfiles/" + owner,
    f.actor,
    "0".repeat(64),
  ]);
  const second = randomUUID();
  await pool.query(
    "insert into zyra.businesses(id,name,slug,owner_id,owner_verified_at) values($1,'Second','second-store',$2,now())",
    [second, f.actor],
  );
  await pool.query(
    "insert into zyra.books(business_id,environment) values($1,'test')",
    [second],
  );
  await pool.query("update zyra.businesses set settings='{}'");
  const challenge = await link(user, { owner, kind: "individual" });
  const { message, ...fields } = challenge;
  const proof = {
    ...fields,
    signature: await account.signMessage({ message }),
  };
  for (const other of [
    { ...user, id: randomUUID() },
    { ...user, email: "stranger@example.test" },
    { ...user, emailVerified: false },
  ])
    await assert.rejects(link(other, proof), { status: 403 });
  await assert.rejects(link(user, { ...proof, time: Date.now() - 301000 }), {
    status: 403,
  });
  const claims = await Promise.allSettled([
    link(user, proof),
    link(user, proof),
  ]);
  assert.equal(claims.filter((r) => r.status === "fulfilled").length, 1);
  const session = claims.find((r) => r.status === "fulfilled").value;
  const shop = await createShop(pool, undefined, { workflow: config.workflow });
  assert.equal((await shop.snapshot(session.token)).businesses.length, 2);
  const auth = await localAuth(pool, config.origin, async () => {});
  await assert.rejects(auth.resume(user, session.token, "unrelated"), {
    status: 403,
  });
  const next = await auth.resume(user, session.token, "second-store");
  assert.equal((await shop.snapshot(next.token)).slug, "second-store");
  await assert.rejects(
    withMerchant(pool, session.token, undefined, () => {}),
    { status: 401 },
  );
  assert.equal((await pool.query(overviewQuery)).rowCount, 2);
  assert.equal(
    (
      await pool.query(
        "select count(*)::int n from zyra.audit_events where action='legacy.email_linked'",
      )
    ).rows[0].n,
    2,
  );
});

test("Next handler uses secure cookies, open email registration and PostgreSQL through sign-in, signup, inventory and logout", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const original = process.env;
  process.env = {
    ...original,
    ...env,
    DATABASE_URL: "postgres://localhost:1/unused",
    DIDIT_ENVIRONMENT: "sandbox",
    DIDIT_API_KEY: "test",
    DIDIT_WORKFLOW_ID: randomUUID(),
    EMAIL_PROVIDER: "resend",
    RESEND_API_KEY: "test",
    RESEND_FROM: "sender@example.test",
    CROSSMINT_STAGING_API_KEY: "",
  };
  t.after(() => {
    process.env = original;
  });
  const { getPostgres } = await import("../src/db/runtime-pool.ts");
  const runtimePool = getPostgres();
  t.mock.method(runtimePool, "query", async (q, ...args) => {
    if (typeof q === "string" && q.includes("current_setting('neon.branch_id'"))
      return {
        rows: [
          {
            branch: "br-raspy-mountain-bo7t4r7s",
            db: "neondb",
            initialized: true,
          },
        ],
      };
    return pool.query(q, ...args);
  });
  t.mock.method(runtimePool, "connect", (...args) => pool.connect(...args));
  let otp;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(String(url), "https://api.resend.com/emails");
    otp = JSON.parse(opts.body).text.match(/\b\d{6}\b/)[0];
    return Response.json({ id: randomUUID() });
  });
  const jar = new Map();
  async function call(action, body, extra = {}) {
    const headers = {
      host: "shop.example.test",
      origin: env.BETTER_AUTH_URL,
      "content-type": "application/json",
      cookie: [...jar.values()].join("; "),
      ...extra,
    };
    const result = await (body ? POST : GET)(
      new Request(request.url + action, {
        headers,
        method: body ? "POST" : "GET",
        body: JSON.stringify(body),
      }),
    );
    for (const value of result.headers.getSetCookie()) {
      assert.match(value, /; Secure/i);
      assert.match(value, /; HttpOnly/i);
      jar.set(value.split("=")[0], value.split(";")[0]);
    }
    return result;
  }
  const email = "owner@example.test";
  assert.equal(
    (await call("/send", { email }, { origin: "https://unrelated.test" }))
      .status,
    403,
  );
  assert.equal((await call("/send", { email: "invalid" })).status, 400);
  assert.equal(otp, undefined);
  assert.equal((await call("/send", { email })).status, 200);
  assert.ok(otp);
  assert.equal((await call("/verify", { email, otp })).status, 200);
  assert.equal(
    (
      await call("/signup", {
        email,
        slug: "new-shop",
        name: "New Shop",
        phone: "0241112222",
        category: "Retail",
        kind: "individual",
      })
    ).status,
    200,
  );
  const shop = await (await call("")).json();
  assert.equal(shop.slug, "new-shop");
  assert.equal(shop.approved, false);
  const res = await call(
    "",
    {
      command: {
        action: "product",
        name: "Rice",
        sku: "RICE",
        priceMinor: "250",
      },
      key: randomUUID(),
    },
    { "x-shop-session": shop.session },
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).products.length, 1);
  assert.equal((await call("/logout", {})).status, 200);
  assert.equal((await call("")).status, 401);

  // A migrated Thirdweb email must still prove inbox ownership.
  jar.clear();
  const legacyEmail = "legacy@example.test";
  const id = randomUUID();
  const migrated = fixture({ slug: "legacy-store" });
  for (const [sql, params] of migrated.seed) await pool.query(sql, params);
  await pool.query(
    `insert into zyra_auth_user(id,name,email,"emailVerified") values($1,'',$2,false)`,
    [id, legacyEmail],
  );
  await pool.query(
    "insert into zyra.identities(provider,subject,merchant_id,verified_at) values('better-auth',$1,$2,now())",
    [id, migrated.actor],
  );
  assert.equal((await call("/resume", {})).status, 401);
  assert.equal((await call("/send", { email: legacyEmail })).status, 200);
  assert.equal((await call("/verify", { email: legacyEmail, otp })).status, 200);
  assert.equal((await (await call("/resume", {})).json()).registered, true);
  assert.equal((await (await call("")).json()).slug, migrated.slug);
});

test("only owners provision staff and revocation ends the cashier session", async (t) => {
  const { pool, close } = await localPostgres();
  t.after(close);
  const provider = { workflow: randomUUID() };
  const shop = await createShop(pool, undefined, provider);
  const auth = await localAuth(pool, env.BETTER_AUTH_URL, async () => {});
  const owner = {
    id: randomUUID(),
    email: "owner@example.test",
    emailVerified: true,
  };
  const staff = {
    id: randomUUID(),
    email: "cashier@example.test",
    emailVerified: true,
  };
  const ctx = await shop.signup(
    {
      email: owner.email,
      slug: "test-market",
      name: "Market",
      phone: "0241112222",
      category: "Retail",
      kind: "individual",
    },
    "",
    owner,
  );
  const invite = {
    key: randomUUID(),
    command: { action: "staff", role: "cashier", email: staff.email },
  };
  for (let i = 0; i < 2; i++) {
    const view = await shop.run(ctx.token, ctx.session, invite, owner);
    assert.equal(view.team.length, 1);
    assert.equal(view.team[0].pending, true);
  }
  await assert.rejects(auth.resume({ ...staff, emailVerified: false }, ""), {
    status: 403,
  });
  const cashier = await auth.resume(staff, "");
  const snapshot = await shop.snapshot(cashier.token);
  assert.equal(snapshot.role, "cashier");
  assert.deepEqual(snapshot.team, []);
  await assert.rejects(
    shop.run(cashier.token, cashier.session, invite, staff),
    { status: 403 },
  );
  await shop.run(
    ctx.token,
    ctx.session,
    { key: randomUUID(), command: { ...invite.command, role: "remove" } },
    owner,
  );
  await assert.rejects(shop.snapshot(cashier.token), { status: 401 });
  assert.equal(await auth.resume(staff, ""), null);
});

import { shopMode } from "../src/lib/merchant/shop-api.ts";
test("only explicit local development uses the standalone sandbox", async () => {
  assert.deepEqual(shopMode("development", "1"), {
    hosted: false,
    endpoint: "/api/sandbox",
  });
  for (const [mode, flag] of [
    ["production", "1"],
    ["production"],
    ["development"],
    ["development", "0"],
    ["test", "1"],
  ]) {
    assert.deepEqual(shopMode(mode, flag), {
      hosted: true,
      endpoint: "/api/shop",
    });
  }
  assert.equal(
    (await GET(new Request(env.BETTER_AUTH_URL + "/api/sandbox"))).status,
    404,
  );
});

test("hosted setup accepts the same 32 bytes in hex or padded Base64 and rejects malformed or reused keys", async () => {
  const pool = {
    query: async () => ({
      rows: [
        {
          branch: "br-raspy-mountain-bo7t4r7s",
          db: "neondb",
          initialized: true,
        },
      ],
    }),
  };
  const bytes = randomBytes(32);
  const hex = bytes.toString("hex");
  const b64 = bytes.toString("base64");
  for (const value of [hex, hex.toUpperCase(), b64]) {
    const config = await enableHosted(pool, {
      ...env,
      ZYRA_PROFILE_KEY: value,
    });
    assert.deepEqual(config.profileKey, bytes);
  }
  for (const value of [
    undefined,
    "",
    hex.slice(1),
    b64.slice(0, -1),
    b64 + "!",
    b64.slice(0, 42) + "B=",
    randomBytes(33).toString("base64"),
  ]) {
    await assert.rejects(
      enableHosted(pool, { ...env, ZYRA_PROFILE_KEY: value }),
      /Missing secure/,
    );
  }
  await assert.rejects(
    enableHosted(pool, {
      ...env,
      ZYRA_PROFILE_KEY: b64,
      BETTER_AUTH_SECRET: hex,
    }),
    /Missing secure/,
  );
});
