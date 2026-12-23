import type { Pool, PoolClient } from "pg";
import { transaction } from "./merchant-session";
import { getPostgres } from "./runtime-pool";

// Provider-specific recovery cursors are deliberately separate from receipts.
type Payload = Record<string, unknown>;
type Version = { version: number };
type Ref = { id: string; queue: string };
export async function writeJob(
  db: PoolClient,
  ref: Ref,
  data: Payload,
  merge = false,
  expected?: Version,
) {
  const result = await db.query(
    `insert into zyra.payment_jobs as j(queue,key,payload)
 values($1,$2,$3)
 on conflict(queue,key) do update set version=j.version+1,
 payload=case when $4 then j.payload||excluded.payload else excluded.payload end
 where ($5::int is null or j.version=$5)
 returning payload`,
    [ref.queue, ref.id, data, merge, expected?.version],
  );
  if (!result.rowCount) throw Error("Job changed");
  const row = result.rows[0].payload;
  const due = row.pending ? 0 : row.due;
  await db.query(
    "update zyra.payment_jobs set due=$3 where queue=$1 and key=$2",
    [
      ref.queue,
      ref.id,
      Number.isSafeInteger(due) && due < Number.MAX_SAFE_INTEGER
        ? new Date(due)
        : null,
    ],
  );
  if (ref.queue === "cctpTestnet" && ref.id.startsWith("stl_")) {
    const updated = await db.query(
      `update zyra.settlements set state=$2,payer=$3,burn_hash=$4,mint_hash=$5,
 pending=$6,cursor=$7,settled_at=case when $2='settled' then clock_timestamp() end
 where link_id=$1 and state<>'settled' and receiver=$8`,
      [
        ref.id,
        row.state,
        row.payer,
        row.hash?.toLowerCase(),
        row.mint,
        row.pending,
        row,
        row.receiver,
      ],
    );
    if (updated.rowCount !== 1) throw Error("Unknown settlement");
  }
}
export class JobRef {
  constructor(
    readonly store: JobStore,
    readonly queue: string,
    readonly id: string,
  ) {}
  get() {
    return this.store.read(this);
  }
  update(data: Payload, guard: { lastUpdateTime: Version }) {
    return transaction(this.store.pool, (db) =>
      writeJob(db, this, data, true, guard.lastUpdateTime),
    );
  }
}
function snapshot(ref: JobRef, row?: { payload: Payload; version: number }) {
  return {
    ref,
    id: ref.id,
    exists: !!row,
    get: (key: string) => row?.payload[key],
    data: () => row?.payload,
    updateTime: {
      version: row?.version ?? 0,
      isEqual: (v: Version) => v.version === row?.version,
    },
  };
}
export type JobSnapshot = ReturnType<typeof snapshot>;
export class JobTransaction {
  private writes: Array<() => Promise<void>> = [];
  constructor(readonly db: PoolClient) {}
  async get(ref: JobRef) {
    await this.db.query("select pg_advisory_xact_lock(3103,hashtext($1))", [
      ref.queue + ":" + ref.id,
    ]);
    return ref.store.read(ref, this.db);
  }
  set(ref: JobRef, data: Payload, opts?: { merge: boolean }) {
    this.writes.push(() => writeJob(this.db, ref, data, opts?.merge));
  }
  update(ref: JobRef, data: Payload) {
    this.set(ref, data, { merge: true });
  }
  async flush() {
    for (const save of this.writes) await save();
  }
}
export class JobStore {
  constructor(readonly pool: Pool) {}
  collection(id: string) {
    return { id, store: this, doc: (key: string) => new JobRef(this, id, key) };
  }
  async read(ref: JobRef, db: Pool | PoolClient = this.pool) {
    const { rows } = await db.query(
      "select version,payload from zyra.payment_jobs where queue=$1 and key=$2",
      [ref.queue, ref.id],
    );
    return snapshot(ref, rows[0]);
  }
  async getAll(...refs: JobRef[]) {
    if (!refs.length) return [];
    const { rows } = await this.pool.query(
      "select key,version,payload from zyra.payment_jobs where queue=$1 and key=any($2)",
      [refs[0].queue, refs.map((r) => r.id)],
    );
    return refs.map((ref) =>
      snapshot(
        ref,
        rows.find((r) => r.key === ref.id),
      ),
    );
  }
  async ready(queue: string, cursor?: string) {
    const { rows } = await this.pool.query(
      `select key,version,payload from zyra.payment_jobs
 where queue=$1 and due<=clock_timestamp() and key>$2 order by ${cursor === undefined ? "due," : ""}key limit 10`,
      [queue, cursor ?? ""],
    );
    return rows.map((row) => snapshot(new JobRef(this, queue, row.key), row));
  }
  runTransaction<T>(task: (tx: JobTransaction) => Promise<T>) {
    return transaction(this.pool, async (db) => {
      const tx = new JobTransaction(db);
      const result = await task(tx);
      await tx.flush();
      return result;
    });
  }
}
export const paymentStore = () => new JobStore(getPostgres());
