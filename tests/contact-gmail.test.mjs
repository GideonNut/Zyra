import { test } from "node:test";
import assert from "node:assert/strict";
import { gmailContactDelivery } from "../scripts/sandbox/email.mjs";

const env = {
  GMAIL_USER: "store.test@gmail.com",
  GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
};
test("Sales and support go only to the configured Gmail user and reply to the visitor", async () => {
  const out = [];
  const deliver = gmailContactDelivery(env, (opts) => {
    assert.equal(opts.host, "smtp.gmail.com");
    assert.equal(opts.secure, true);
    return {
      sendMail: async (data) => {
        out.push(data);
        return { accepted: [env.GMAIL_USER], rejected: [] };
      },
    };
  });
  for (const topic of ["sales", "support"])
    await deliver(topic, "customer@example.com", "Order help");
  assert.equal(out.length, 2);
  assert.notEqual(out[0].subject, out[1].subject);
  for (const mail of out) {
    assert.deepEqual(mail.to, [env.GMAIL_USER]);
    assert.equal(mail.from, "Zyra <store.test@gmail.com>");
    assert.equal(mail.replyTo, "customer@example.com");
    assert.equal(mail.text, "Order help");
  }
  await assert.rejects(
    deliver("sales", "customer@example.com\nBcc: bad@example.com", "hi"),
  );
  assert.equal(out.length, 2);
});
test("Missing settings or failed SMTP cannot report success", async () => {
  assert.throws(() => gmailContactDelivery({}));
  const deliver = gmailContactDelivery(env, () => ({
    sendMail: async () => ({ accepted: [], rejected: [env.GMAIL_USER] }),
  }));
  await assert.rejects(deliver("support", "customer@example.com", "test"));
});
