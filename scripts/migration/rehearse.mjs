import { localPostgres } from "./local.mjs";
import { importSnapshot } from "./import.mjs";
import { synthetic } from "./synthetic.mjs";

try {
  const { pool, close } = await localPostgres();
  try {
    const snapshot = synthetic();
    const preview = await importSnapshot(pool, snapshot, { dryRun: true });
    const first = await importSnapshot(pool, snapshot);
    const repeat = await importSnapshot(pool, snapshot);
    console.log(JSON.stringify({ preview, first, repeat }, null, 2));
  } finally {
    await close();
  }
} catch (error) {
  // Never echo SQL parameters or source documents in CLI diagnostics.
  console.error(
    "Local rehearsal failed",
    error.cause?.code ?? error.code ?? "validation",
    error.cause?.constraint ?? "",
  );
  process.exitCode = 1;
}
