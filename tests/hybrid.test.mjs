import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nextBatch, parseReferences, planResume } from "../src/lib/settlement-refs.ts";

test("empty, invalid and oversized requests cannot wake the full queue", () => {
  for (const input of [null, [], {}, ["stl_bad/id"], ["stl_a", 4], Array(11).fill("tw_a")]) {
    assert.equal(parseReferences(input), null);
  }
  assert.deepEqual(parseReferences(["stl_a", "stl_a", "zyra_b"]), ["stl_a", "zyra_b"]);
});

test("dashboard rotates through all loaded invoices, including a partial batch", () => {
  const refs = Array.from({ length: 23 }, (_, i) => "stl_" + i);
  assert.deepEqual([0, 10, 20].flatMap(offset => nextBatch(refs, offset)), refs);
  assert.deepEqual(nextBatch(refs, 23), refs.slice(0, 10));
});

test("only due jobs from the requested invoices resume and only confirmed mints show paid", () => {
  const jobs = new Map([
    ["stl_a", { pending: true }], ["stl_b", { pending: true, nextCheck: 101 }],
    ["stl_c", { pending: false, state: "settled" }], ["stl_d", { state: "review" }],
    ["stl_other", { pending: true }], ["stl_open", undefined],
  ]);
  const proofs = new Map([
    ["stl_c", { due: 100 }], ["tw_b", { due: 200 }],
    ["zyra_c", { due: Number.MAX_SAFE_INTEGER }], ["stl_other", { due: 1 }],
  ]);
  assert.deepEqual(planResume(
    ["stl_a","stl_b","stl_c","stl_d","stl_open","tw_b","zyra_c"], jobs, proofs, 100
  ), { transfers: ["stl_a"], registry: ["stl_c"], paid: ["stl_c"], done: ["stl_d", "zyra_c"] });
});

test("Hobby recovery uses one daily authenticated route", () => {
  const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url)));
  assert.deepEqual(config.crons, [{ path: "/api/cron/payments", schedule: "0 3 * * *" }]);
});
