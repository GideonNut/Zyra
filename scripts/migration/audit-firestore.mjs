import { inventory, summarize } from "./inventory.mjs";
import { registryId } from "../../src/lib/invoice-registry/queue.ts";
try {
  const report = summarize(
    await inventory(),
    process.env.ZYRA_TESTNET_REGISTRY_HMAC ? registryId : null,
  );
  console.log(JSON.stringify(report, null, 2));
} catch {
  console.error("Inventory incomplete. No record values logged.");
  process.exitCode = 1;
}
