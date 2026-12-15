import test from "node:test";
import assert from "node:assert/strict";
import { intentAction, recoverBurn, verifyBurn, recoveryMs } from "../src/lib/cctp/recovery.ts";
import { planResume } from "../src/lib/settlement-refs.ts";
import { keccak256, stringToHex } from "thirdweb/utils";

const hash = "0x" + "11".repeat(32);
const other = "0x" + "22".repeat(32);
const payer = "0x" + "ab".repeat(20);
const plan = { chainId: 84532, messenger: "0x" + "cd".repeat(20), token: "0x" + "ef".repeat(20), data: "0xdeadbeef" };
const intent = { created: 1700000000000, state: "confirming", payer, startBlock: 100, cursor: 100, attempt: "unique" };
const tx = { hash, to: plan.messenger, from: payer, input: plan.data, chainId: "0x14a34", blockHash: other };
const receipt = { transactionHash: hash, blockNumber: "0x69", blockHash: other, status: "0x1" };

function mockRpc({ transaction = tx, mined = receipt, logs = () => [], tip = 50000, seconds = 2 } = {}) {
  return async (method, [arg]) => {
    if (method === "eth_blockNumber") return "0x" + tip.toString(16);
    if (method === "eth_getBlockByNumber") return {
      number: arg, timestamp: "0x" + Math.floor(intent.created / 1000 + (Number(arg) - intent.startBlock) * seconds).toString(16)
    };
    if (method === "eth_getLogs") return logs(arg);
    if (method === "eth_getTransactionByHash") return transaction;
    if (method === "eth_getTransactionReceipt") return mined;
    throw new Error("Unexpected RPC");
  };
}

test("daily recovery finds a burn without a hash from checkout", async () => {
  const rpc = mockRpc({ logs: filter => {
    assert.equal(filter.address, plan.messenger);
    assert.equal(filter.topics[0], keccak256(stringToHex(
      "DepositForBurn(address,uint256,address,bytes32,uint32,bytes32,bytes32,uint256,uint32,bytes)")));
    assert.ok(filter.topics[1].endsWith(plan.token.slice(2)));
    assert.ok(filter.topics[2].endsWith(payer.slice(2)));
    return [{ transactionHash: hash }];
  }});
  assert.deepEqual(await recoverBurn(rpc, plan, intent, Infinity), { hash });
});

test("successful submitted hash skips logs, reverted hash cannot settle", async () => {
  const submitted = { ...intent, candidate: hash };
  assert.deepEqual(await recoverBurn(mockRpc({ logs: () => assert.fail() }), plan, submitted, Infinity), { hash });
  const failed = mockRpc({ mined: { ...receipt, status: "0x0" } });
  assert.deepEqual(await recoverBurn(failed, plan, submitted, Infinity), { reverted: true });
});

test("wrong invoice calldata, payer, messenger, transaction, chain or old block fails verification", async () => {
  for (const patch of [{ input: "0x1234" }, { from: plan.token }, { to: null }, { hash: other }, { chainId: "0x1" }]) {
    const rpc = mockRpc({ transaction: { ...tx, ...patch } });
    assert.equal(await verifyBurn(rpc, plan, hash, intent), "invalid");
  }
  assert.equal(await verifyBurn(mockRpc({ mined: { ...receipt, blockNumber: "0x1" } }), plan, hash, intent), "invalid");
});

test("missing receipt, reorg and provider failures never skip a potential burn", async () => {
  for (const mined of [null, { ...receipt, blockHash: hash }]) {
    const rpc = mockRpc({ mined, logs: () => [{ transactionHash: hash }] });
    assert.deepEqual(await recoverBurn(rpc, plan, intent, Infinity), { cursor: 100 });
  }
  await assert.rejects(recoverBurn(mockRpc({ logs: () => { throw Error("offline"); } }), plan, intent, Infinity));
});

test("abandoned prompt expires only after full scan, respecting RPC limits and deadlines", async () => {
  const pages = [];
  const rpc = mockRpc({ logs: f => { pages.push([Number(f.fromBlock), Number(f.toBlock)]); return []; } });
  assert.deepEqual(await recoverBurn(rpc, plan, intent, 0), { cursor: 100 });
  assert.deepEqual(await recoverBurn(rpc, plan, intent, Infinity), { expired: true });
  assert.deepEqual(pages, [[100,299],[300,499],[500,699],[700,899],[900,1099]]);
  assert.deepEqual(await recoverBurn(mockRpc({ tip: 148 }), plan, intent, Infinity), { cursor: 136 });
});

test("only the initiating attempt can cancel or register a hash, and duplicate requests cannot replace it", () => {
  assert.equal(intentAction(intent, "cancel", "wrong"), null);
  assert.equal(intentAction(intent, "submit", undefined, hash), null);
  assert.equal(intentAction(intent, "submit", "unique", "fake"), null);
  assert.deepEqual(intentAction(intent, "cancel", "unique"), { state: "cancelled", pending: false });
  assert.deepEqual(intentAction(intent, "submit", "unique", hash), { candidate: hash });
  const sent = { ...intent, candidate: hash };
  assert.equal(intentAction(sent, "cancel", "unique"), null);
  assert.equal(intentAction(sent, "submit", "unique", other), null);
  assert.equal(intentAction({ ...intent, state: "settled" }, "cancel", "unique"), null);
});

test("dashboard resumes a missing-hash attempt and keeps cancelled invoices available for retries", () => {
  const jobs = new Map([["stl_1", { ...intent, pending: true }], ["stl_2", { state: "cancelled" }]]);
  assert.deepEqual(planResume([...jobs.keys()], jobs, new Map(), Date.now()),
    { transfers: ["stl_1"], registry: [], paid: [], done: [] });
});

test("fast Base blocks do not expire a checkout after three minutes", async () => {
  assert.equal(recoveryMs, 1800000);
  const rpc = mockRpc({ seconds: 0.2, tip: 1010 });
  assert.deepEqual(await recoverBurn(rpc, plan, intent, Infinity), { cursor: 998 });
});

test("wall time must also pass even if the RPC reports a future block", async () => {
  const fresh = { ...intent, created: Date.now() };
  const rpc = async (method, args) => {
    if (method === "eth_getBlockByNumber") assert.fail("cannot expire");
    return mockRpc()(method, args);
  };
  assert.deepEqual(await recoverBurn(rpc, plan, fresh, Infinity), { cursor: 1100 });
});

test("a delayed burn in minute 29 survives interrupted scans and matches the original invoice", async () => {
  const number = intent.startBlock + 8700;
  const rpc = mockRpc({ seconds: 0.2, mined: { ...receipt, blockNumber: "0x" + number.toString(16) },
    logs: filter => {
      const first = Number(filter.fromBlock), last = Number(filter.toBlock);
      assert.ok(last - first < 200);
      return first <= number && number <= last ? [{ transactionHash: hash }] : [];
    } });
  const job = { ...intent };
  for (let i = 0; i < 10; i++) {
    const result = await recoverBurn(rpc, plan, job, Infinity);
    if (result.hash) return assert.equal(result.hash, hash);
    assert.ok(result.cursor > job.cursor);
    job.cursor = result.cursor;
  }
  assert.fail("missed late burn");
});

test("cannot release an outstanding candidate or expire on an invalid timestamp", async () => {
  const submitted = { ...intent, candidate: hash };
  const result = await recoverBurn(mockRpc({ mined: null }), plan, submitted, Infinity);
  assert.ok(result.cursor > intent.startBlock);
  await assert.rejects(recoverBurn(async (method, args) =>
    method === "eth_getBlockByNumber" ? null : mockRpc()(method, args), plan, intent, Infinity));
});

test("a wrapped burn carrying the same invoice hook requires review instead of retry", async () => {
  const hook = "31".repeat(128);
  const encoded = { ...plan, data: "0xdeadbeef" + "00".repeat(9 * 32) + hook };
  const rpc = mockRpc({
    transaction: { ...tx, to: payer },
    logs: () => [{ transactionHash: hash, data: "0x00" + hook }],
  });
  assert.deepEqual(await recoverBurn(rpc, encoded, intent, Infinity), { review: hash });
});

test("fast chain expires only after scanning 30 minutes including a reorg margin", async () => {
  const job = { ...intent, cursor: 9000 };
  assert.deepEqual(await recoverBurn(mockRpc({ tip: 9100, seconds: 0.2 }), plan, job, Infinity), { cursor: 9088 });
  assert.deepEqual(await recoverBurn(mockRpc({ tip: 9120, seconds: 0.2 }), plan, job, Infinity), { expired: true });
});
