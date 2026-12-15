import test from "node:test";
import assert from "node:assert/strict";
import { missingSessionChain } from "../src/lib/cctp/wallet-error.ts";

test("recognize only the rejected WalletConnect session network", () => {
  const message = "Missing or invalid. request() chainId: eip155:84532";
  assert.ok(missingSessionChain(message, 84532));
  assert.ok(missingSessionChain(new Error("Switch failed", { cause: new Error(message) }), 84532));
  assert.equal(missingSessionChain(message, 8453), false);
  assert.equal(missingSessionChain(new Error("RPC timed out"), 84532), false);
});
