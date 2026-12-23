import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Exercise the real worker and recovery logic. No database writes, signatures
// or network requests leave this process.
test("daily scan recovers a late demo burn, waits for Circle, then records one confirmed Stellar mint", async t => {
  const hash = "0x" + "aa".repeat(32), mint = "bb".repeat(32);
  const plan = { chainId: 84532, data: "0x1234", token: "0x" + "22".repeat(20), messenger: "0x" + "33".repeat(20) };
  const id = "demo_worker";
  const payer = "0x" + "44".repeat(20);
  const created = Date.now() - 3600000;
  let row = { id, payer, state: "confirming", pending: true, amount: "10000000", receiver: "test",
    startBlock: 100, cursor: 100, created, attempt: "test" };
  const doc = () => ({ id, data: () => ({ ...row }), get: key => row[key] });
  const query = { where: () => query, orderBy: () => query, limit: () => query, doc,
    get: async () => ({ docs: [doc()], size: 1 }) };
  const db = {
    collection: () => query, ready: async () => [doc()], getAll: async () => [doc()],
    runTransaction: async fn => fn({
      get: async () => doc(), update: (_, patch) => Object.assign(row, patch),
      set: (_, data) => { row = { ...data }; },
    }),
  };
  let attest = false, confirmed = false, sends = 0;
  const proofs = [];
  const server = {
    sendTransaction: async () => { sends++; return { status: "PENDING", hash: mint }; },
    pollTransaction: async () => ({ status: "NOT_FOUND" }),
    getTransaction: async () => ({ status: confirmed ? "SUCCESS" : "NOT_FOUND" }),
  };
  globalThis.workerFixture = { db, plan, server, proofs, prepare: () => attest ? { hash: () => Buffer.from(mint, "hex") } : null };
  const mocks = {
    "./burn": "export const burnPlan = async () => f.plan",
    "../../db/payment-jobs": "export const paymentStore = () => f.db",
    "../invoice-registry/queue": "export const cryptoTerms = () => {}, stage = (_, terms, tx) => f.proofs.push([terms.reference, tx])",
    "./settle": "export const relayer = () => ({ server: f.server }), prepareMint = f.prepare",
  };
  const hooks = registerHooks({ resolve(name, context, next) {
    if (context.parentURL?.endsWith("/cctp/jobs.ts")) {
      if (Object.hasOwn(mocks, name)) return { shortCircuit: true, url: "data:text/javascript," +
        encodeURIComponent("const f = globalThis.workerFixture; " + mocks[name]) };
      if (name.startsWith("./")) return { shortCircuit: true, url: new URL(name + ".ts", context.parentURL).href };
    }
    return next(name, context);
  }});
  t.after(() => { hooks.deregister(); delete globalThis.workerFixture; });
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const { method, params: [arg] } = JSON.parse(options.body);
    const respond = result => Response.json({ result });
    switch (method) {
      case "eth_blockNumber": return respond("0x5000");
      case "eth_getBlockByNumber": return respond({ number: arg, timestamp: "0x" +
        Math.floor(created / 1000 + (Number(arg) - 100) / 5).toString(16) });
      case "eth_getLogs": return respond(Number(arg.fromBlock) <= 8800 && Number(arg.toBlock) >= 8800 ? [{ transactionHash: hash }] : []);
      case "eth_getTransactionByHash": return respond({ hash, chainId: "0x14a34", input: plan.data, from: payer, to: plan.messenger, blockHash: hash });
      case "eth_getTransactionReceipt": return respond({ transactionHash: hash, blockHash: hash, blockNumber: "0x2260", status: "0x1" });
      default: throw Error("Unexpected RPC");
    }
  });
  const { drain, advanceTransfers } = await import("../src/lib/cctp/jobs.ts");
  await drain(Infinity);
  assert.equal(row.state, "attesting");
  assert.equal(row.hash, hash);
  assert.equal(sends, 0);
  const poll = () => { row.nextCheck = 0; return advanceTransfers([id], Infinity); };
  attest = true;
  await poll();
  assert.equal(row.state, "minting");
  await poll();
  assert.equal(proofs.length, 0);
  confirmed = true;
  await poll();
  await poll();
  assert.equal(sends, 1);
  assert.equal(row.state, "settled");
  assert.equal(row.pending, false);
  assert.deepEqual(proofs, [[id, mint]]);
});
