import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { registerHooks } from "node:module";

test("only an intact and unexpired admin session authorizes invitations", async t => {
  const hooks = registerHooks({resolve(id, context, next) {
    if (id === "next/headers") return {
      shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(`
        const jar = new Map();
        export async function cookies() {
          return {
            set: (name, value, options) => jar.set(name, { value, options }),
            get: name => jar.get(name),
            delete: name => jar.delete(name)
          };
        }`)
    };
    return next(id, context);
  }});
  t.after(() => hooks.deregister());
  const { isAdmin, startSession, endSession } = await import("../src/lib/admin-session.ts");
  const { cookies } = await import("next/headers");
  const jar = await cookies();
  const secret = randomBytes(32).toString("hex");
  process.env.MASTER_ADMIN_PASSWORD = secret;
  assert.equal(await isAdmin(), false);
  await startSession(secret);
  assert.equal(await isAdmin(), true);
  const { options, value } = jar.get("zyra-admin");
  assert.equal(options.httpOnly, true);
  assert.equal(options.sameSite, "strict");
  jar.set("zyra-admin", value.replace(/^./, "9"));
  assert.equal(await isAdmin(), false);
  jar.set("zyra-admin", value);
  const now = Date.now();
  const clock = t.mock.method(Date, "now", () => now + 5 * 3600000);
  assert.equal(await isAdmin(), false);
  clock.mock.restore();
  assert.equal(await isAdmin(), true);
  await endSession();
  assert.equal(await isAdmin(), false);
});
