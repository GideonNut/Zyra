import test from "node:test";
import assert from "node:assert/strict";
import { loadSession } from "../src/lib/merchant/client-session.ts";

const owner = "0x" + "a".repeat(40);
const unauthorized = () => Response.json({ error: "Sign in" }, { status: 401 });

test("email sign-in completes one challenge across mounts and reuses the session", async t => {
  let authenticated = false, proofs = 0;
  const account = { address: owner, async signMessage({message}) {
    proofs++;
    assert.equal(message, "one-time challenge");
    return "proof";
  }};
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/merchant");
    const body = JSON.parse(options.body);
    assert.equal(body.owner, owner);
    calls.push(body.action);
    if (body.action === "challenge") return Response.json({message: "one-time challenge"});
    if (body.action === "login") {
      assert.equal(body.signature, "proof");
      authenticated = true;
      return Response.json({});
    }
    assert.equal(body.slug, "my-shop");
    return authenticated ? Response.json({authorized: false}) : unauthorized();
  });
  const load = () => loadSession(owner, "my-shop", "session", () => account);
  const results = await Promise.all([load(), load()]);
  assert.deepEqual(results, [{authorized: false}, {authorized: false}]);
  await load();
  assert.equal(proofs, 1);
  assert.deepEqual(calls, ["session", "session", "challenge", "login", "session", "session", "session"]);
});

test("never silently signs for external wallets, changed accounts or service errors", async t => {
  let code = 401;
  const requests = t.mock.method(globalThis, "fetch", async () => Response.json({}, {status:code}));
  const signMessage = t.mock.fn();
  await assert.rejects(loadSession(owner, undefined, "status", undefined));
  await assert.rejects(loadSession(owner, undefined, "session", () => ({address:"other",signMessage})));
  for (code of [403,503]) {
    await assert.rejects(loadSession(owner, undefined, "session", () => ({address:owner,signMessage})));
  }
  assert.equal(requests.mock.callCount(), 4);
  assert.equal(signMessage.mock.callCount(), 0);
});

test("no retry loop on blocked cookies, and a manual retry can recover", async t => {
  let persist = false, signedIn = false, proofs = 0;
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const {action} = JSON.parse(options.body);
    if (action === "challenge") return Response.json({message:"challenge"});
    if (action === "login") {
      signedIn = persist;
      return Response.json({});
    }
    return signedIn ? Response.json({authorized:true}) : unauthorized();
  });
  const load = () => loadSession(owner, undefined, "status", () => ({
    address: owner, async signMessage() { proofs++; return "proof"; },
  }));
  await assert.rejects(load(), {action:"status",status:401});
  assert.equal(proofs,1);
  persist = true;
  assert.deepEqual(await load(),{authorized:true});
  assert.equal(proofs,2);
});
