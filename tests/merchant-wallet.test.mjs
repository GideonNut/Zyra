import { createHash, randomBytes } from "node:crypto";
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

test("custody isolates owners, preserves legacy recovery, and retries with one protected key", async t => {
  // Load the real route with a create-only in-memory Firestore double.
  const hooks = registerHooks({ resolve(id, context, next) {
    if (id === "@/lib/merchant/session") return { shortCircuit: true,
      url: "data:text/javascript,export const sessionOwner=()=>globalThis.session" };
    if (id === "firebase-admin/app") return { shortCircuit: true,
      url: "data:text/javascript,export const getApp=()=>({options:{credential:{getAccessToken:()=>({access_token:'test'})}}})" };
    if (id === "./firestore") {
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(`
        const rows = globalThis.rows = new Map();
        let version = 1;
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
                id: key,
                get: async () => ({ data: () => rows.get(name + key), exists: rows.has(name + key), updateTime: version }),
                update: async (data, condition) => {
                  if (condition.lastUpdateTime !== version) throw Error("stale");
                  rows.set(name + key, {...rows.get(name + key), ...data});
                  return {writeTime: ++version};
                },
                set: row => rows.set(name + key, row),
                create: async row => {
                  if (rows.has(name + key)) throw Object.assign(Error("duplicate"), {code: 6});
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
  assert.equal((await invoke("provision")).status, 403);
  globalThis.session = owner;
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
  assert.equal((await invoke("provision", { slug: "shop" })).status, 403);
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
  globalThis.session = results[0] ? owner : address;
  assert.equal((await invoke("provision", { slug: "shop", owner: globalThis.session })).status, 403);
  assert.equal((await invoke("provision", { slug: "shop", owner: winner })).status, 403);
  globalThis.session = owner;
  assert.equal((await invoke("register", body)).status, 403);
  const collection = "stellarTestnetMerchantWallets";
  globalThis.rows.set(collection + owner + ":", { ...backup, tokenHash: createHash("sha256").update(token).digest("hex") });
  assert.deepEqual(await (await invoke("provision")).json(), { receiver: pair.publicKey(), managed: false });
  assert.equal((await invoke("recover", { token: await lookupToken(signature) })).status, 403);
  const restored = await (await invoke("recover", { token })).json();
  await assert.rejects(unseal(restored, signature));
  const again = await account.signMessage({ message: unlock });
  assert.equal((await unseal(restored, again)).publicKey(), pair.publicKey());
  globalThis.session = winner;
  const setup = () => invoke("provision", { slug: "shop", owner: winner });
  const id = collection + winner + ":shop";
  const row = () => globalThis.rows.get(id);
  delete process.env.STELLAR_TESTNET_KMS_KEY;
  delete process.env.STELLAR_TESTNET_WALLET_KEY;
  delete process.env.STELLAR_TESTNET_PREVIOUS_WALLET_KEY;
  assert.equal((await setup()).status, 503);
  assert.equal(row(), undefined);
  process.env.STELLAR_TESTNET_KMS_KEY = "projects/demo/locations/global/keyRings/zyra/cryptoKeys/test";
  const vault = new Map();
  let currentRow = row;
  let funded = false, offline = true, trusts = 0, decrypts = 0;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (url.startsWith("https://cloudkms.googleapis.com/v1/")) {
      assert.equal(opts.redirect, "error");
      assert.equal(opts.headers.Authorization, "Bearer test");
      const { plaintext, ciphertext, additionalAuthenticatedData: aad } = JSON.parse(opts.body);
      if (url.endsWith(":encrypt")) {
        const key = "sealed-" + vault.size;
        vault.set(key, { plaintext, aad });
        return Response.json({ ciphertext: key });
      }
      decrypts++;
      const stored = vault.get(ciphertext);
      if (offline || stored.aad !== aad) return new Response(null, { status: 403 });
      return Response.json({ plaintext: stored.plaintext });
    }
    if (url.startsWith("https://friendbot.stellar.org/")) {
      assert.equal(currentRow().receiver, undefined);
      assert.ok(url.endsWith(currentRow().publicKey));
      funded = true;
      return Response.json({});
    }
    assert.ok(url.startsWith("https://horizon-testnet.stellar.org/"));
    if (opts.method === "POST") {
      const tx = TransactionBuilder.fromXDR(opts.body.get("tx"), Networks.TESTNET);
      assert.equal(tx.source, currentRow().publicKey);
      assert.equal(tx.operations.length, 1);
      assert.equal(tx.operations[0].type, "changeTrust");
      assert.ok(Keypair.fromPublicKey(tx.source).verify(tx.hash(), tx.signatures[0].signature));
      trusts++;
      return Response.json({});
    }
    return funded ? Response.json({sequence: "10", balances: trusts ? [
      {asset_code: "USDC", asset_issuer: getUsdcIssuer("testnet"), is_authorized: true}
    ] : []}) : new Response(null, {status: 404});
  });
  const failures = await Promise.all([setup(), setup()]);
  assert.ok(failures.every(r => r.status === 503));
  assert.equal(decrypts, 1);
  assert.equal(funded, false);
  const pending = row();
  assert.equal(pending.receiver, undefined);
  assert.deepEqual(Object.keys(pending).sort(), ["ciphertext", "format", "publicKey", "retryAfter"]);
  offline = false;
  assert.equal((await setup()).status, 503);
  const time = Date.now();
  t.mock.method(Date, "now", () => time + 61000);
  const result = await setup();
  assert.equal(result.headers.get("cache-control"), "no-store");
  const expected = { receiver: pending.publicKey, managed: true };
  assert.deepEqual(await result.json(), expected);
  assert.equal(row().receiver, pending.publicKey);
  assert.deepEqual(await (await setup()).json(), expected);
  assert.equal(trusts, 1);
  assert.equal(decrypts, 2);
  assert.equal((await invoke("recover", {slug: "shop", owner: winner, token})).status, 403);
  globalThis.session = address;
  globalThis.rows.set(collection + address + ":", { ...pending, retryAfter: 0 });
  assert.equal((await invoke("provision", {owner: address})).status, 503);
  assert.equal(decrypts, 3);
  assert.equal(trusts, 1);
  // Start with a fresh test account, independent of the KMS fixture.
  delete process.env.STELLAR_TESTNET_KMS_KEY;
  const aesOwner = (await generateAccount({ client })).address.toLowerCase();
  globalThis.session = aesOwner;
  const localSetup = () => invoke("provision", { owner: aesOwner });
  const localId = collection + aesOwner + ":";
  const local = () => globalThis.rows.get(localId);
  process.env.STELLAR_TESTNET_WALLET_KEY = "invalid";
  assert.equal((await localSetup()).status, 503);
  assert.equal(local(), undefined);
  const originalKey = randomBytes(32).toString("base64");
  process.env.STELLAR_TESTNET_WALLET_KEY = originalKey;
  currentRow = local;
  funded = false;
  trusts = 0;
  const response = await localSetup();
  assert.equal(response.status, 200);
  const firstRecord = local();
  const wallet = { receiver: firstRecord.publicKey, managed: true };
  assert.deepEqual(await response.json(), wallet);
  assert.match(firstRecord.format, /^zyra-stellar-testnet-aes256gcm-v1:/);
  assert.equal(Buffer.from(firstRecord.ciphertext, "base64").length, 60);
  assert.deepEqual(Object.keys(firstRecord).sort(), ["ciphertext", "format", "publicKey", "receiver", "retryAfter"]);
  assert.equal(decrypts, 3);
  assert.equal(trusts, 1);
  assert.equal((await invoke("recover", {owner: aesOwner, token})).status, 403);
  assert.deepEqual(await (await localSetup()).json(), wallet);
  const { openSeed, protectSeed } = await import("../src/lib/testnet-key-protection.ts");
  const scope = aesOwner + ":";
  const seed = await openSeed(scope, wallet.receiver, firstRecord);
  assert.equal(Keypair.fromRawEd25519Seed(seed).publicKey(), wallet.receiver);
  assert.notEqual((await protectSeed(scope, wallet.receiver, seed)).ciphertext, firstRecord.ciphertext);
  await assert.rejects(openSeed(scope + "shop", wallet.receiver, firstRecord));
  await assert.rejects(openSeed(scope, pair.publicKey(), firstRecord));
  for (const index of [0, 12, 59]) {
    const bytes = Buffer.from(firstRecord.ciphertext, "base64");
    bytes[index] ^= 1;
    await assert.rejects(openSeed(scope, wallet.receiver, { ...firstRecord, ciphertext: bytes.toString("base64") }));
  }
  process.env.STELLAR_TESTNET_WALLET_KEY = randomBytes(32).toString("base64");
  assert.equal((await localSetup()).status, 503);
  assert.equal(local().ciphertext, firstRecord.ciphertext);
  process.env.STELLAR_TESTNET_PREVIOUS_WALLET_KEY = originalKey;
  Date.now.mock.mockImplementation(() => time + 130000);
  assert.deepEqual(await (await localSetup()).json(), wallet);
  const rotated = local();
  assert.notEqual(rotated.format, firstRecord.format);
  delete process.env.STELLAR_TESTNET_PREVIOUS_WALLET_KEY;
  assert.deepEqual(await openSeed(scope, wallet.receiver, rotated), seed);
  process.env.STELLAR_TESTNET_KMS_KEY = "projects/demo/locations/global/keyRings/zyra/cryptoKeys/test";
  offline = true;
  assert.equal((await localSetup()).status, 503);
  assert.equal(local().ciphertext, rotated.ciphertext);
  assert.equal(local().receiver, wallet.receiver);
  offline = false;
  Date.now.mock.mockImplementation(() => time + 200000);
  assert.deepEqual(await (await localSetup()).json(), wallet);
  delete process.env.STELLAR_TESTNET_WALLET_KEY;
  assert.deepEqual(await openSeed(scope, wallet.receiver, local()), seed);
  assert.equal(trusts, 1);
  delete process.env.STELLAR_TESTNET_KMS_KEY;
  process.env.STELLAR_TESTNET_WALLET_KEY = originalKey;
  assert.equal((await localSetup()).status, 503);
  assert.equal(local().format, "zyra-stellar-testnet-v1");
  globalThis.session = owner;
  process.env.NEXT_PUBLIC_STELLAR_NETWORK = "public";
  await assert.rejects(openSeed(scope, wallet.receiver, firstRecord));
  await assert.rejects(protectSeed(scope, wallet.receiver, seed));
  assert.equal((await invoke("provision")).status, 403);
});
