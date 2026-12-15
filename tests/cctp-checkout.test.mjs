import test from "node:test";
import assert from "node:assert/strict";
import { checkGas, currentStep } from "../src/lib/cctp/checkout.ts";

test("check ETH again after approval and never assume a sponsored burn", async () => {
  let balance = 100n;
  const read = async () => balance;
  assert.ok(await checkGas(read, async () => ({ wei: 20n })));
  balance -= 20n;
  assert.equal(await checkGas(read, async () => ({ wei: 81n })), false);
  assert.ok(await checkGas(read, async () => ({ wei: 80n })));
  balance = 0n;
  assert.equal(await checkGas(read, () => assert.fail()), false);
  await assert.rejects(checkGas(async () => 100n, async () => { throw Error("RPC unavailable"); }));
});

test("approval alone never shows a completed payment", () => {
  assert.equal(currentStep(undefined, false), 0);
  assert.equal(currentStep(undefined, true), 1);
  assert.deepEqual(["confirming", "attesting", "minting", "settled"].map(state => currentStep(state, false)), [1, 2, 3, 4]);
});
