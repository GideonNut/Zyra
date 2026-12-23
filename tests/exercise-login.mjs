import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { localPostgres } from "../scripts/migration/local.mjs";
import { localAuth } from "../scripts/sandbox/auth.mjs";
import { serveShop } from "../scripts/sandbox/http.mjs";
import { createShop } from "../scripts/sandbox/shop.mjs";
const fetchBeforeMocks = globalThis.fetch;

export async function exerciseLogin(t, deliver, readCode) {
  const { pool, close } = await localPostgres();
  t.after(close);
  const originalFetch = fetchBeforeMocks;
  let auth, host;
  const shop = await createShop(pool, () => assert.fail("No local inbox"), {
    workflow: randomUUID(),
  });
  const server = createServer((req, res) =>
    serveShop(shop, host, req, res, auth),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  host = "127.0.0.1:" + server.address().port;
  const origin = "http://" + host;
  auth = await localAuth(pool, origin, deliver);
  function browser() {
    const jar = new Map();
    return async (action, body) => {
      const response = await originalFetch(origin + "/api/sandbox/" + action, {
        method: "POST",
        headers: {
          origin,
          cookie: [...jar.values()].join("; "),
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
      for (const line of response.headers.getSetCookie())
        jar.set(line.split("=")[0], line.split(";")[0]);
      return response;
    };
  }
  const accounts = ["one@example.test", "two@example.test"].map((email) => ({
    email,
    call: browser(),
  }));
  for (const { email, call } of accounts) {
    const r = await call("send", { email });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), {});
  }
  for (const { email, call } of accounts) {
    const otp = readCode(email);
    const r = await call("verify", { email, otp });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), {});
    assert.deepEqual(await (await call("resume", {})).json(), { email });
  }
  const failed = await browser()("send", { email: "failed@example.test" });
  assert.equal(failed.status, 503);
  assert.doesNotMatch(await failed.text(), /private failure|failed@/);
  assert.equal(
    (await pool.query('select count(*) from "zyra_auth_user" where "emailVerified"'))
      .rows[0].count,
    "2",
  );
}
