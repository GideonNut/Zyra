import test from "node:test";
import assert from "node:assert/strict";
import { authorized, runWithLease } from "../src/lib/payment-scheduler.ts";

test("cron requires a configured secret and exact bearer token", () => {
  assert.equal(authorized("Bearer undefined", undefined), false);
  assert.equal(authorized("Bearer ", ""), false);
  for (const header of [null, "token", "Bearer wrong", "Bearer token "]) {
    assert.equal(authorized(header, "token"), false);
  }
  assert.equal(authorized("Bearer token", "token"), true);
});

function fixture(row = {}) {
  const db = {
    collection: () => ({ doc: () => ({}) }),
    runTransaction: fn => fn({
      get: async () => ({ data: () => ({ ...row }), get: key => row[key] }),
      set: (_, data) => Object.assign(row, data),
      update: (_, data) => Object.assign(row, data),
    }),
  };
  return { row, run: (fn, scoped) => runWithLease(db, "test", fn, scoped) };
}

test("overlap skips a claimed queue and the next batch resumes at the cursor", async () => {
  const { run } = fixture();
  await run(async deadline => {
    assert.ok(deadline > Date.now());
    assert.equal(await run(() => assert.fail("duplicate")), "busy");
    return "invoice";
  });
  await run(async (_, cursor) => assert.equal(cursor, "invoice"));
});

test("exceptions release the lease and preserve the previous cursor", async () => {
  const { run } = fixture({ cursor: "previous" });
  await assert.rejects(run(async () => { throw Error("offline"); }), /offline/);
  assert.equal(await run(async (_, cursor) => assert.equal(cursor, "previous")), "completed");
});

test("an expired lease can be reclaimed and stale cleanup cannot unlock a successor", async () => {
  const { run, row } = fixture({ expires: Date.now() - 1, owner: "expired" });
  await run(async () => {
    assert.notEqual(row.owner, "expired");
    row.owner = "successor";
  });
  assert.equal(await run(() => assert.fail("successor still active")), "busy");
});

test("browser batches preserve the recovery cursor and share the cron lease", async () => {
  const { row, run } = fixture({ cursor: "daily" });
  await run(async () => {
    assert.equal(await run(() => assert.fail("overlap")), "busy");
  }, true);
  assert.equal(row.cursor, "daily");
});
