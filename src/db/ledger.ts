import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { and, eq, inArray } from "drizzle-orm";
import { accounts, type bucket, journals, postings } from "./schema";

type Journal = Omit<
  typeof journals.$inferInsert,
  "id" | "recordedAt" | "lineCount"
>;
type Line = { accountId: string; delta: bigint };

// Accept an existing Drizzle transaction so payment confirmation and posting
// can be committed together. Duplicates fail rather than silently accepting
// a different amount under the same key.
type Tx = Parameters<Parameters<NodePgDatabase["transaction"]>[0]>[0];

export async function postJournal(
  tx: Tx,
  event: Journal,
  lines: readonly Line[],
) {
  const [journal] = await tx
    .insert(journals)
    .values({ ...event, lineCount: lines.length })
    .returning({ id: journals.id });
  await tx.insert(postings).values(
    lines.map(({ accountId, delta }) => ({
      bookId: event.bookId,
      asset: event.asset,
      journalId: journal.id,
      accountId,
      delta: delta.toString(),
    })),
  );
  return journal.id;
}

type Bucket = (typeof bucket.enumValues)[number];
const movements = {
  settle: ["pending", "available"],
  reserve: ["available", "reserved"],
  release: ["reserved", "available"],
} as const satisfies Record<string, [Bucket, Bucket]>;

// Internal accounting only. No provider calls or payout authority.
export async function moveFunds(
  tx: Tx,
  scope: Pick<Journal, "bookId" | "asset" | "eventKey">,
  action: keyof typeof movements,
  amount: bigint,
) {
  if (typeof amount !== "bigint" || amount <= BigInt(0)) {
    throw new RangeError("Expected positive integer units");
  }
  const [from, to] = movements[action];
  const rows = await tx
    .select({ id: accounts.id, bucket: accounts.bucket })
    .from(accounts)
    .where(
      and(
        eq(accounts.bookId, scope.bookId),
        eq(accounts.asset, scope.asset),
        inArray(accounts.bucket, [from, to]),
      ),
    )
    .orderBy(accounts.id)
    .for("no key update");
  if (rows.length !== 2) throw new Error("Missing ledger bucket");
  return postJournal(
    tx,
    {
      bookId: scope.bookId,
      asset: scope.asset,
      eventKey: scope.eventKey,
      description: action,
    },
    rows.map(({ id, bucket }) => ({
      accountId: id,
      delta: bucket === from ? -amount : amount,
    })),
  );
}
