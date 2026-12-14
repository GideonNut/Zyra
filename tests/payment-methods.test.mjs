import test from "node:test";
import assert from "node:assert/strict";
import { getStellarReceiver, hasCryptoPaymentConfiguration } from "../src/lib/payment-methods.ts";

test("merchants without a receiving wallet cannot enable Stellar payments", () => {
  for (const payment of [undefined, {}, { receiver: "" }, { receiver: "  " }]) {
    assert.equal(getStellarReceiver(payment), undefined);
    assert.equal(hasCryptoPaymentConfiguration(payment), false);
  }
});

test("each merchant uses its own receiver", () => {
  for (const receiver of ["merchantA", "merchantB"]) {
    assert.equal(getStellarReceiver({ receiver }), receiver);
    assert.equal(hasCryptoPaymentConfiguration({ receiver }), true);
  }
});
