import { retryOnline } from "../db/online-payments";
import { paymentStore } from "@/db/payment-jobs";
import { enabled } from "./invoice-registry/queue";
import { runWithLease } from "./payment-scheduler";

export async function runPaymentWorkers() {
  const tasks: Promise<string>[] = [
    runWithLease(paymentStore(), "onlineReceipts", (deadline) =>
      retryOnline(deadline),
    ),
  ];
  if (process.env.CCTP_ENABLED === "true") {
    tasks.push(
      import("./cctp/jobs").then(({ transfers, drain }) =>
        runWithLease(paymentStore(), transfers().id, drain),
      ),
    );
  }
  if (enabled()) {
    tasks.push(
      import("./invoice-registry/worker").then(({ drainRegistry }) =>
        runWithLease(paymentStore(), "invoiceRegistryTestnet", (deadline) =>
          drainRegistry(deadline),
        ),
      ),
    );
  }
  // Keep both tasks alive until the slower one finishes even if its peer fails.
  const results = await Promise.allSettled(tasks);
  if (results.some((result) => result.status === "rejected")) {
    throw new Error("Payment queue unavailable");
  }
}

// Public requests can only wake already verified, due jobs for specific invoices.
// Never call the unrestricted cron drain with browser input.
export async function resumePayments(ids: string[], references: string[]) {
  const tasks: Promise<string>[] = [];
  if (ids.length && process.env.CCTP_ENABLED === "true") {
    tasks.push(
      import("./cctp/jobs").then(({ transfers, advanceTransfers }) =>
        runWithLease(
          paymentStore(),
          transfers().id,
          (deadline) => advanceTransfers(ids, deadline),
          true,
        ),
      ),
    );
  }
  if (references.length && enabled()) {
    tasks.push(
      import("./invoice-registry/worker").then(({ drainRegistry }) =>
        runWithLease(
          paymentStore(),
          "invoiceRegistryTestnet",
          (deadline) => drainRegistry(deadline, references),
          true,
        ),
      ),
    );
  }
  const results = await Promise.allSettled(tasks);
  if (results.some((result) => result.status === "rejected")) {
    console.warn("Payment resume failed, retrying on the next poll");
  }
}
