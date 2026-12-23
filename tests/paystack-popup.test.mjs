import assert from "node:assert/strict";
import test from "node:test";
import { openPaystack } from "../src/lib/paystack-popup.ts";

test("closing the popup allows a retry with the same server access code", async () => {
  let attempts = 0;
  const popup = {
    resumeTransaction(code, callbacks) {
      assert.equal(code, "from-server");
      if (++attempts === 1) callbacks.onCancel();
      else callbacks.onSuccess({ reference: "ignored" });
    },
  };
  assert.equal(await openPaystack(popup, "from-server"), false);
  assert.equal(await openPaystack(popup, "from-server"), true);
});
test("no popup success on missing code or provider errors", async () => {
  const popup = {
    resumeTransaction(_, callbacks) {
      callbacks.onError();
    },
  };
  await assert.rejects(openPaystack(popup, ""), /Missing/);
  await assert.rejects(openPaystack(popup, "code"), /unavailable/);
});
