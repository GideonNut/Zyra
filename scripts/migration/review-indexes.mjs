// Catalog screening complements workload plans. Do not infer that every FK
// needs an extra index or that an unused constraint index can be dropped.
import { localPostgres, assertLocal } from "./local.mjs";
import assert from "node:assert/strict";

const { pool, close } = await localPostgres();
try {
  assertLocal(pool);
  const all = (
    await pool.query(`select t.relname as relation,i.relname as name,
 ix.indisvalid and ix.indisready as valid,ix.indisunique as unique_index,
 pg_get_indexdef(i.oid) as definition
 from pg_index ix join pg_class t on t.oid=ix.indrelid
 join pg_class i on i.oid=ix.indexrelid where t.relnamespace='zyra'::regnamespace
 order by 1,2`)
  ).rows;
  assert(all.length > 0 && all.every((r) => r.valid));
  const seen = new Map(),
    duplicates = [];
  for (const r of all) {
    const shape = r.definition.slice(r.definition.indexOf(" ON "));
    if (seen.has(shape)) duplicates.push([seen.get(shape), r.name]);
    seen.set(shape, r.name);
  }
  const fks = (
    await pool.query(`select c.conrelid::regclass::text as relation, c.conname as name,
 exists(select from pg_index i where i.indrelid=c.conrelid and i.indisvalid
 and i.indpred is null and i.indkey[0]=any(c.conkey)) as leading_key
 from pg_constraint c where c.contype='f' and c.connamespace='zyra'::regnamespace order by 1,2`)
  ).rows;
  console.log(
    JSON.stringify(
      {
        summary: {
          indexes: all.length,
          unique: all.filter((x) => x.unique_index).length,
          duplicates,
          foreignKeys: fks.length,
          withoutLeadingKey: fks.filter((x) => !x.leading_key).length,
        },
        all,
        fks,
      },
      null,
      2,
    ),
  );
} finally {
  await close();
}
