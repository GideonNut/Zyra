import test from "node:test";
import assert from "node:assert/strict";
import { StrKey } from "@stellar/stellar-sdk";
import { baseUnits, decodeCircleBytes, hook, matchesOrder, live } from "../src/lib/cctp/protocol.ts";

const order = {
  id: "stl_invoice_1",
  receiver: StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 8)),
  amount: "10000000",
};

test("only exactly representable, positive Stellar amounts can be burned", () => {
  assert.equal(baseUnits(order.amount), 1000000n);
  assert.equal(baseUnits("10"), 1n);
  for (const amount of ["0", "1", "10000001", "-10", "1.0", "9223372036854775810"]) {
    assert.throws(() => baseUnits(amount));
  }
});

test("forwarder hook includes the strkey and the specific invoice", () => {
  const data = hook(order.receiver, order.id);
  assert.deepEqual(data.subarray(0, 28), Buffer.alloc(28));
  assert.equal(data.readUInt32BE(28), 56);
  assert.equal(data.subarray(32, 88).toString(), order.receiver);
  assert.ok(data.subarray(88).toString().endsWith(order.id));
  assert.throws(() => hook("G".repeat(56), order.id));
});

test("verify the full Circle V2 message before relaying", () => {
  assert.equal(live, false, "run against testnet");
  const message = Buffer.concat([Buffer.alloc(376), hook(order.receiver, order.id)]);
  for (const [offset, value] of [[0,1],[4,6],[8,27],[140,2000],[144,2000],[148,1],[244,1000000]]) {
    message.writeUInt32BE(value, offset);
  }
  message.write("8fe6b999dc680ccfdd5bf7eb0974218be2542daa", 56, "hex");
  message.write("036cbd53842c5426634e7929541ec2318f3dcf7e", 164, "hex");
  message.set(StrKey.decodeContract("CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP"), 76);
  for (const offset of [108,184]) {
    message.set(StrKey.decodeContract("CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ"), offset);
  }
  assert.ok(matchesOrder(message, order));
  const payer = "0x" + "ab".repeat(20);
  assert.equal(matchesOrder(message, { ...order, payer }), false);
  message.write(payer.slice(2), 260, "hex");
  assert.ok(matchesOrder(message, { ...order, payer }));
  assert.equal(matchesOrder(message, { ...order, payer: "0x" + "ff".repeat(20) }), false);
  assert.equal(matchesOrder(message, { ...order, payer: "" }), false);
  assert.equal(matchesOrder(message, {...order, id: "stl_invoice_2"}), false);
  assert.equal(matchesOrder(message.subarray(0, 100), order), false);
  for (const offset of [0,4,8,44,76,108,140,147,148,152,184,216,280,312,376,410]) {
    const changed = Buffer.from(message);
    changed[offset] ^= offset === 147 ? 16 : 1;
    assert.equal(matchesOrder(changed, order), false, "modified byte " + offset);
  }
});

test("Circle hex fields reject truncation, trailing garbage and missing values", () => {
  for (const value of [null, undefined, 12, "0x", "abcd", "0xabc", "0xabzz", "0x00 "]) {
    assert.equal(decodeCircleBytes(value), null);
  }
  assert.deepEqual(decodeCircleBytes("0x00Ab"), Buffer.from([0, 171]));
});
