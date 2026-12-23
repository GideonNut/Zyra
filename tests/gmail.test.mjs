import nodemailer from "nodemailer";
import { createServer as createTLS } from "node:tls";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { emailDelivery } from "../scripts/sandbox/email.mjs";

import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { exerciseLogin } from "./exercise-login.mjs";
const gmail = {
  EMAIL_PROVIDER: "gmail",
  GMAIL_USER: "test.sender@gmail.com",
  GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
};
test("Gmail rejects misconfiguration, injection and unconfirmed delivery", async () => {
  for (const bad of [
    { EMAIL_PROVIDER: "unknown" },
    { GMAIL_USER: "" },
    { GMAIL_APP_PASSWORD: "" },
  ])
    assert.throws(() => emailDelivery({ ...gmail, ...bad }));
  const deliver = emailDelivery(gmail, () => ({
    sendMail: async () => ({ accepted: [] }),
  }));
  await assert.rejects(
    deliver("a@example.test\r\nBcc:x@example.test", "123456"),
    /Invalid/,
  );
  await assert.rejects(deliver("a@example.test", "123456"), /delivery failed/);
});

test("Better Auth and Nodemailer sign in two users through local TLS SMTP and handle rejection", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "zyra-smtp-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
      "-keyout",
      "key",
      "-out",
      "cert",
    ],
    { cwd: dir, stdio: "ignore" },
  );
  const cert = readFileSync(join(dir, "cert"));
  const messages = new Map();
  const smtp = createTLS(
    { key: readFileSync(join(dir, "key")), cert },
    (socket) => {
      const reply = (line) => socket.write(line + "\r\n");
      let authenticated = false,
        recipient,
        body;
      reply("220 localhost");
      createInterface({ input: socket }).on("line", (line) => {
        if (body !== undefined) {
          if (line !== ".") {
            body += line + "\n";
            return;
          }
          messages.set(recipient, body);
          body = undefined;
          return reply("250 accepted");
        }
        if (line.startsWith("EHLO "))
          return reply("250-localhost\r\n250 AUTH PLAIN");
        if (line.startsWith("AUTH PLAIN ")) {
          authenticated =
            Buffer.from(line.slice(11), "base64").toString() ===
            "\0test.sender@gmail.com\0abcdefghijklmnop";
          return reply(authenticated ? "235 OK" : "535 denied");
        }
        if (!authenticated) return reply("530 login required");
        if (line === "MAIL FROM:<test.sender@gmail.com>")
          return reply("250 OK");
        if (line.startsWith("RCPT TO:")) {
          recipient = line.match(/<([^>]+)>/)[1];
          return reply(
            recipient === "failed@example.test"
              ? "550 private failure"
              : "250 OK",
          );
        }
        if (line === "DATA") {
          body = "";
          return reply("354 send data");
        }
        return socket.end("221 bye\r\n");
      });
    },
  );
  smtp.listen(0, "127.0.0.1");
  await once(smtp, "listening");
  t.after(() => smtp.close());
  const deliver = emailDelivery(gmail, (options) => {
    assert.equal(options.host, "smtp.gmail.com");
    assert.equal(options.port, 465);
    assert.equal(options.secure, true);
    return nodemailer.createTransport({
      ...options,
      host: "127.0.0.1",
      port: smtp.address().port,
      tls: { ...options.tls, ca: cert, servername: "localhost" },
    });
  });
  await exerciseLogin(t, deliver, (email) => {
    const raw = messages.get(email);
    assert.match(raw, /From: Zyra <test.sender@gmail.com>/);
    assert.ok(raw.includes("To: " + email));
    assert.match(raw, /Subject: Your Zyra sign-in code\n/);
    return raw.match(/code is (\d{6})/)[1];
  });
});
