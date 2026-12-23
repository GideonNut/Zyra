import { adaptLegacy } from "./legacy.mjs";
import { legacyFixture } from "./legacy-fixture.mjs";
import { localPostgres } from "./local.mjs";
import { importSnapshot } from "./import.mjs";

function counts(exceptions) {
  const reasons = {};
  for (const { reason } of exceptions)
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  return reasons;
}
try {
  const unbound = adaptLegacy(legacyFixture());
  if (unbound.snapshot) throw Error("Unverified data accepted");
  const verified = adaptLegacy(legacyFixture({ verified: true }));
  const { pool, close } = await localPostgres();
  try {
    const first = await importSnapshot(pool, verified.snapshot);
    const replay = await importSnapshot(pool, verified.snapshot);
    const {
      rows: [products],
    } = await pool.query(
      "select count(*)::int products,count(*) filter(where sku is null)::int missing_sku,count(*) filter(where cost is null)::int unknown_cost from products",
    );
    console.log(
      JSON.stringify(
        {
          source: "synthetic",
          beforeVerification: { accepted: 0, held: counts(unbound.exceptions) },
          afterSimulatedVerification: {
            ...first,
            products,
            held: counts(verified.exceptions),
          },
          replay,
        },
        null,
        2,
      ),
    );
  } finally {
    await close();
  }
} catch {
  console.error("Legacy rehearsal failed. No record details logged.");
  process.exitCode = 1;
}
