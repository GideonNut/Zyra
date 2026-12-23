import { emailDelivery } from "../scripts/sandbox/email.mjs";

import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { exerciseLogin } from "./exercise-login.mjs";
import { resendDelivery } from "../scripts/sandbox/email.mjs";

test("email delivery requires a key and a custom domain and sanitizes errors", async () => {
  assert.throws(() => resendDelivery({}), /RESEND_API_KEY/);
  const env = { RESEND_API_KEY: "test-only", RESEND_FROM: "test@example.test" };
  assert.throws(
    () => resendDelivery({ RESEND_API_KEY: "test-only" }),
    /verified domain/,
  );
  assert.throws(
    () => resendDelivery({ ...env, RESEND_FROM: "onboarding@resend.dev" }),
    /verified domain/,
  );
  for (const result of [
    { error: { message: "provider diagnostics" } },
    { data: {} },
  ]) {
    const deliver = resendDelivery(env, {
      emails: { send: async () => result },
    });
    await assert.rejects(deliver("test@example.test", "001234"), {
      message: "Sign-in email delivery failed",
    });
  }
});

test("two independent Better Auth sign-ins through Resend SDK with simulated HTTP", async (t) => {
  const messages = new Map();
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (String(url) !== "https://api.resend.com/emails")
      throw Error("Unexpected request");
    const body = JSON.parse(opts.body);
    const [email] = body.to;
    if (email === "failed@example.test")
      return Response.json({ message: "private failure" }, { status: 403 });
    messages.set(email, body);
    return Response.json({ id: randomUUID() });
  });
  const from = "Zyra <login@example.test>";
  await exerciseLogin(
    t,
    emailDelivery({ RESEND_API_KEY: "test-only", RESEND_FROM: from }),
    (email) => {
      const msg = messages.get(email);
      assert.deepEqual(msg.to, [email]);
      assert.equal(msg.from, from);
      const otp = msg.text.match(/\b\d{6}\b/)[0];
      assert.ok(msg.html.includes(otp) && !msg.subject.includes(otp));
      return otp;
    },
  );
});
