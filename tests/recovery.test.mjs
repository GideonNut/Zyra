import test from "node:test";
import assert from "node:assert/strict";
import { intentAction, recoverBurn, verifyBurn } from "../src/lib/cctp/recovery.ts";
import { planResume } from "../src/lib/settlement-refs.ts";
import { keccak256, stringToHex } from "thirdweb/utils";

const hash = "0x" + "11".repeat(32);
const other = "0x" + "22".repeat(32);
const payer = "0x" + "ab".repeat(20);
const plan = { chainId: 84532, messenger: "0x" + "cd".repeat(20), token: "0x" + "ef".repeat(20), data: "0xdeadbeef" };
const intent = { state: "confirming", payer, startBlock: 100, cursor: 100, attempt: "unique" };
const tx = { hash, to: plan.messenger, from: payer, input: plan.data, chainId: "0x14a34", blockHash: other };
const receipt = { transactionHash: hash, blockNumber: "0x69", blockHash: other, status: "0x1" };

function mockRpc({ transaction = tx, mined = receipt, logs = () => [], tip = 50000 } = {}) {
  return async (method, [arg]) => {
    if (method === "eth_blockNumber") return "0x" + tip.toString(16);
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
  assert.deepEqual(pages, [[100,299],[300,499],[500,699],[700,899],[900,1000]]);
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
