export const batchSize = 10;

export function validReference(value: unknown): value is string {
  return typeof value === "string" && /^(?:stl|tw|zyra|demo)_[a-z0-9_-]{1,96}$/.test(value);
}

export function parseReferences(input: unknown) {
  if (!Array.isArray(input) || !input.length || input.length > batchSize ||
      !input.every(validReference)) return null;
  return [...new Set(input)];
}

// Cycle through large dashboards without starving older invoices.
export function nextBatch(refs: string[], offset: number) {
  const start = offset % (refs.length || 1);
  return refs.slice(start, start + batchSize);
}

type Transfer = { pending?: boolean; state?: string; nextCheck?: number };
type Proof = { due?: number };

export function planResume(
  refs: string[], jobs: Map<string, Transfer | undefined>,
  proofs: Map<string, Proof | undefined>, now: number,
) {
  const transfers: string[] = [];
  const registry: string[] = [];
  const paid: string[] = [];
  const done: string[] = [];
  for (const ref of refs) {
    const job = jobs.get(ref);
    const due = proofs.get(ref)?.due ?? Number.MAX_SAFE_INTEGER;
    if (job?.pending && (job.nextCheck ?? 0) <= now) transfers.push(ref);
    if (due <= now) registry.push(ref);
    if (job?.state === "settled") paid.push(ref);
    // Unpaid Stellar links may receive a new burn while the dashboard is open.
    if (jobs.has(ref) && job?.state !== "settled" && job?.state !== "review") continue;
    if (due === Number.MAX_SAFE_INTEGER) done.push(ref);
  }
  return { transfers, registry, paid, done };
}
