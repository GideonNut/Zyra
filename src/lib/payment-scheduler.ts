import { randomUUID, timingSafeEqual } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

export function authorized(header: string | null, secret: string | undefined) {
  if (!secret?.trim() || !header) return false;
  const expected = Buffer.from("Bearer " + secret);
  const actual = Buffer.from(header);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// The lease outlives Vercel's 60s function limit. A killed process needs no cleanup.
export async function runWithLease(
  db: Firestore, name: string, run: (deadline: number, cursor?: string) => Promise<string | void>,
  scoped = false,
) {
  const ref = db.collection("paymentWorkerLeases").doc(name);
  const owner = randomUUID();
  const deadline = Date.now() + 35000;
  const claim = await db.runTransaction(async tx => {
    const previous = (await tx.get(ref)).data();
    if (previous && previous.expires > Date.now()) return null;
    tx.set(ref, { owner, expires: Date.now() + 90000 }, { merge: true });
    return { cursor: previous?.cursor };
  });
  if (!claim) return "busy";

  let cursor = claim.cursor;
  try {
    const next = await run(deadline, cursor);
    // Browser-triggered batches must not reset the daily recovery cursor.
    if (!scoped) cursor = next || null;
    return "completed";
  } finally {
    await db.runTransaction(async tx => {
      if ((await tx.get(ref)).get("owner") === owner) {
        tx.update(ref, { expires: 0, cursor: cursor ?? null });
      }
    });
  }
}
