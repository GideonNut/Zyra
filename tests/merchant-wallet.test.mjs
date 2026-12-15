import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Keypair, TransactionBuilder, Networks } from "@stellar/stellar-sdk/base";
import { createThirdwebClient } from "thirdweb";
import { generateAccount } from "thirdweb/wallets";
import { activate, seal, unseal, bindingMessage, lookupToken, unlockMessage } from "../src/lib/testnet-wallet.ts";
import { getUsdcIssuer } from "../src/lib/stellar.ts";
import { getThirdwebCurrency, getThirdwebNetwork } from "../src/lib/thirdweb-payment-options.ts";

test("Celo mainnet uses Circle USDC and native CELO", () => {
  assert.equal(getThirdwebNetwork(42220).chain.nativeCurrency.symbol, "CELO");
  const token = getThirdwebCurrency(42220, "USDC");
  assert.equal(token.address, "0xcebA9300f2b948710d2653dD7B07f33A8B32118C");
  assert.equal(token.decimals, 6);
  assert.equal(getThirdwebCurrency(42220, "CELO").address, undefined);
  assert.equal(getThirdwebCurrency(42220, "CELO").decimals, 18);
});

test("only creates the missing Circle trustline and confirms authorization", async t => {
  const pair = Keypair.random();
  const issuer = getUsdcIssuer("testnet");
  let funds = 0, writes = 0;
  const balances = [{ asset_code: "USDC", asset_issuer: getUsdcIssuer("public"), is_authorized: true }];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (url.startsWith("https://friendbot.stellar.org/")) {
      funds++;
      return Response.json({});
    }
    assert.ok(url.startsWith("https://horizon-testnet.stellar.org/"));
    if (opts.method === "POST") {
      const tx = TransactionBuilder.fromXDR(opts.body.get("tx"), Networks.TESTNET);
      assert.equal(tx.operations.length, 1);
      assert.equal(tx.operations[0].type, "changeTrust");
      assert.equal(tx.operations[0].line.getIssuer(), issuer);
      assert.equal(tx.operations[0].line.getCode(), "USDC");
      assert.ok(pair.verify(tx.hash(), tx.signatures[0].signature));
      writes++;
      balances.push({ asset_code: "USDC", asset_issuer: issuer, is_authorized: true });
      return Response.json({});
    }
    return funds ? Response.json({ sequence: "10", balances }) : new Response(null, { status: 404 });
  });
  await activate(pair, issuer);
  await activate(pair, issuer);
  balances[1].is_authorized = false;
  await assert.rejects(activate(pair, issuer), /trustline/);
  assert.equal(funds, 1);
  assert.equal(writes, 1);
});

test("wallet API verifies both signers, isolates companies, and never replaces a registered key", async t => {
  // Load the real route with a create-only in-memory Firestore double.
  const hooks = registerHooks({ resolve(id, context, next) {
    if (id === "./firestore") {
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(`
        const rows = new Map();
        let pending = Promise.resolve();
        export function getFirestoreInstance() {
          return {
            runTransaction(fn) {
              const result = pending.then(() => fn({
                get: ref => ref.get(), set: (ref, data) => ref.set(data),
              }));
              pending = result.catch(() => {});
              return result;
            },
            collection: name => ({
              where: (field, op, slug) => ({ limit: () => ({ get: async () => ({
                size: slug === "shop" ? 1 : 0,
                docs: [{id: slug, createTime: { seconds: 1, nanoseconds: 2 }}]
              }) }) }),
              doc: key => ({
                get: async () => ({ data: () => rows.get(name + key) }),
                set: row => rows.set(name + key, row),
                create: async row => {
                  if (rows.has(name + key)) throw Error("duplicate");
                  rows.set(name + key, row);
                }
              })
            })
          };
        }`) };
    }
    if (id.startsWith("@/lib/") || ["./stellar", "./company-ownership", "./company-claim"].includes(id)) {
      return { shortCircuit: true, url: new URL("../src/lib/" + id.split("/").pop() + ".ts", import.meta.url).href };
    }
    return next(id, context);
  }});
  t.after(() => hooks.deregister());
  const { POST } = await import("../src/app/api/merchant-wallet/route.ts");
  process.env.NEXT_PUBLIC_STELLAR_NETWORK = "testnet";
  const client = createThirdwebClient({ clientId: "test" });
  const account = await generateAccount({ client });
  const owner = account.address.toLowerCase();
  const pair = Keypair.random();
  const unlock = unlockMessage(owner, "personal", pair.publicKey());
  const secret = await account.signMessage({ message: unlock });
  const backup = await seal(pair, secret);
  const token = await lookupToken(secret);
  const message = await bindingMessage(owner, "personal", backup, token);
  const signature = await account.signMessage({ message });
  const proof = Buffer.from(pair.sign(new TextEncoder().encode(message))).toString("base64");
  const invoke = (action, params = {}) => POST(new Request("https://example.org", {
    method: "POST", body: JSON.stringify({ owner, slug: "", action, ...params }),
  }));
  const body = { signature, token, backup, proof };
  const other = await generateAccount({ client });
  assert.equal((await invoke("register", { ...body, signature: await other.signMessage({message}) })).status, 403);
  assert.equal((await invoke("register", { ...body, proof: "" })).status, 403);
  const { inviteOwner, claimCompany, companyOwner } = await import("../src/lib/company-ownership.ts");
  const { claimMessage } = await import("../src/lib/company-claim.ts");
  const sign = async (wallet, code) => wallet.signMessage({
    message: await claimMessage("shop", wallet.address.toLowerCase(), code),
  });
  assert.equal(await inviteOwner("missing"), undefined);
  assert.equal((await invoke("lookup", { slug: "shop" })).status, 403);
  const stale = await inviteOwner("shop");
  const expired = await inviteOwner("shop");
  assert.equal(await claimCompany("shop", owner, stale, await sign(account, stale)), false);
  const now = Date.now();
  const clock = t.mock.method(Date, "now", () => now + 90000000);
  assert.equal(await claimCompany("shop", owner, expired, await sign(account, expired)), false);
  clock.mock.restore();
  const invite = await inviteOwner("shop");
  const signed = await sign(other, invite);
  const address = other.address.toLowerCase();
  assert.equal(await claimCompany("shop", owner, invite, signed), false);
  assert.equal(await claimCompany("shop", address, invite, await sign(other, stale)), false);
  const first = await sign(account, invite);
  const results = await Promise.all([
    claimCompany("shop", address, invite, signed),
    claimCompany("shop", owner, invite, first),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  const winner = results[0] ? address : owner;
  assert.equal(await companyOwner("shop"), winner);
  assert.equal(await claimCompany("shop", address, invite, signed), false);
  assert.equal(await inviteOwner("shop"), undefined);
  assert.equal((await invoke("lookup", { slug: "shop", owner: winner })).status, 200);
  assert.equal((await invoke("lookup", { slug: "shop", owner: results[0] ? owner : address })).status, 403);
  assert.equal((await invoke("register", { ...body, slug: "shop" })).status, 403);
  assert.equal((await invoke("register", body)).status, 200);
  assert.equal((await invoke("register", body)).status, 409);
  assert.deepEqual(await (await invoke("lookup")).json(), { receiver: pair.publicKey() });
  assert.equal((await invoke("recover", { token: await lookupToken(signature) })).status, 403);
  const restored = await (await invoke("recover", { token })).json();
  await assert.rejects(unseal(restored, signature));
  const again = await account.signMessage({ message: unlock });
  assert.equal((await unseal(restored, again)).publicKey(), pair.publicKey());
  process.env.NEXT_PUBLIC_STELLAR_NETWORK = "public";
  assert.equal((await invoke("lookup")).status, 403);
});
