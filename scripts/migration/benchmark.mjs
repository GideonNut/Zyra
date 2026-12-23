// Offline only. No .env, connection string, Firestore or provider calls.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { localPostgres, assertLocal } from "./local.mjs";
import { fixture, product, adjust, invoice } from "./fixture-3e.mjs";

const shops = Array.from({ length: 13 }, () => fixture());
const hot = shops[0];
const stats = {};
async function seed(pool) {
  assertLocal(pool);
  for (const [i, shop] of shops.entries()) {
    for (const args of [...shop.seed, shop.decision("approved")])
      await pool.query(...args);
    const p = [shop.book];
    await pool.query(
      `insert into invoices(book_id,asset,reference,title,method,amount,created_at)
    select $1,'GHS','ref-'||n,'Synthetic','cash',1250,
    current_date - (1+(n-1)/500)*interval '1 day'+(n%500)*interval '1 second'
    from generate_series(1,$2::int) n`,
      [shop.book, i ? 5000 : 60000],
    );
    await pool.query(
      `insert into payments(book_id,asset,invoice_id,provider,provider_reference,tender,amount,fee,state,created_at,confirmed_at)
    select book_id,asset,id,'manual:test',id::text,'cash',amount,0,'confirmed',created_at,created_at
    from invoices where book_id=$1 and (reference like '%0' or reference like '%5')`,
      p,
    );
    await pool.query(
      `insert into ledger_accounts(book_id,asset,code,kind) values($1,'GHS','cash','asset'),($1,'GHS','sales','income')`,
      p,
    );
    await pool.query(
      `with j as (insert into journals(book_id,asset,event_key,description,payment_id,line_count)
   select book_id,asset,id::text,'Fixture',id,2 from payments where book_id=$1 returning *)
   insert into postings(book_id,asset,journal_id,account_id,delta)
   select j.book_id,j.asset,j.id,a.id,case when a.code='cash' then 1250 else -1250 end
   from j join ledger_accounts a using(book_id,asset)`,
      p,
    );
  }
  await pool.query(`insert into import_map(source_path,target_table,target_key,source_digest)
 select 'companyInvoices/'||id,'invoices',id::text,'synthetic' from invoices`);
  await pool.query("analyze");
  stats.seed = (
    await pool.query(`select (select count(*) from invoices)::int invoices,(select count(*) from payments)::int payments,
 (select count(*) from sales)::int sales,(select count(*) from postings)::int postings`)
  ).rows[0];
  assert.deepEqual(stats.seed, {
    invoices: 120000,
    payments: 24000,
    sales: 24000,
    postings: 48000,
  });
}
const queries = {
  dashboard:
    "select id,reference,amount from invoices where book_id=$1 order by created_at desc limit 50",
  lookup: "select * from invoices where book_id=$1 and reference='ref-5000'",
  links:
    "select m.source_path from invoices i join import_map m on m.target_table='invoices' and m.target_key=i.id::text where i.book_id=$1 and i.reference='ref-5000'",
  recent:
    "select sum(amount) from payments where book_id=$1 and state='confirmed' and confirmed_at>=current_date-interval '1 day' and confirmed_at<current_date",
  ledger: "select * from ledger_balances where book_id=$1",
  history:
    "select count(*) from closed_payments where book_id=$1 and day=current_date-120",
  closing: `select count(*) from payments p where p.book_id=$1 and p.state='confirmed' and not exists(select from closed_payments m where m.payment_id=p.id)
 and (p.confirmed_at at time zone 'Africa/Accra')::date<=current_date-1 and
 (select count(*) from daily_closures h where h.book_id=p.book_id and h.day>=(p.confirmed_at at time zone 'Africa/Accra')::date and h.day<current_date-1)=current_date-1-(p.confirmed_at at time zone 'Africa/Accra')::date`,
};
async function plans(pool) {
  const result = {};
  for (const [label, text] of Object.entries(queries)) {
    const samples = [];
    for (let i = 0; i < 6; i++) {
      const plan = (
        await pool.query(
          "explain(analyze,buffers,format json,timing off) " + text,
          [hot.book],
        )
      ).rows[0]["QUERY PLAN"][0];
      if (i) samples.push(plan);
    }
    const m = samples.sort(
      (a, b) => a["Execution Time"] - b["Execution Time"],
    )[2];
    function show(n) {
      return [
        n["Index Name"] ?? n["Node Type"] + " " + (n["Relation Name"] ?? ""),
        ...(n.Plans ?? []).flatMap(show),
      ];
    }
    result[label] = {
      ms: m["Execution Time"],
      blocks: m.Plan["Shared Hit Blocks"] + m.Plan["Shared Read Blocks"],
      plan: show(m.Plan),
    };
  }
  return result;
}
async function closeHistory(pool, from) {
  // Same size and day distribution before and after migration.
  const start = performance.now();
  await pool.query(
    `with archived as (
 insert into daily_closures(book_id,day,closed_at,snapshot,payment_count)
 select book_id,confirmed_at::date,now(),jsonb_build_object('gross',sum(amount)),count(*)
 from payments where book_id=$1 and confirmed_at::date between current_date-$2::int and current_date-$2::int+9
 group by 1,2 returning book_id,day)
 insert into closed_payments(book_id,day,payment_id,asset)
 select p.book_id,a.day,p.id,p.asset from payments p join archived a on a.book_id=p.book_id and a.day=p.confirmed_at::date`,
    [hot.book, from],
  );
  return Math.round(performance.now() - start);
}

const ms = (x) => Math.round(x * 100) / 100;
async function load(n, work) {
  const latencies = [];
  let next = 0;
  const start = performance.now();
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (next < n) {
        const i = next++;
        const t = performance.now();
        await work(i);
        latencies.push(performance.now() - t);
      }
    }),
  );
  const elapsed = performance.now() - start;
  latencies.sort((a, b) => a - b);
  return {
    operations: n,
    perSecond: Math.round((n * 1000) / elapsed),
    medianMs: ms(latencies[Math.ceil(n * 0.5) - 1]),
    p95Ms: ms(latencies[Math.ceil(n * 0.95) - 1]),
    maxMs: ms(latencies.at(-1)),
  };
}

async function stress(pool) {
  const send = async (shop, cmd, key = randomUUID()) =>
    (
      await pool.query("select zyra.merchant_write($1,$2,$3,$4) result", [
        shop.owner,
        shop.slug,
        key,
        cmd,
      ])
    ).rows[0].result;
  const pay = (id) => ({ action: "record", invoiceId: id });
  for (const shop of shops) {
    await send(shop, product);
    await send(shop, { ...adjust, delta: shop === hot ? "601.5" : "150" });
  }
  const sale = async (s) => send(s, pay((await send(s, invoice)).invoiceId));
  stats.distributed = await load(1200, (i) => sale(shops[1 + (i % 12)]));
  stats.singleShop = await load(400, () => sale(hot));
  const ids = await Promise.all(
    Array.from(
      { length: 32 },
      async () => (await send(hot, invoice)).invoiceId,
    ),
  );
  const races = await Promise.allSettled(ids.map((id) => send(hot, pay(id))));
  const ok = races.filter((r) => r.status === "fulfilled");
  assert.equal(ok.length, 1);
  for (const r of races.filter((r) => r.status === "rejected"))
    assert.equal(r.reason.code, "23514");
  const key = randomUUID();
  const id = (await send(hot, { ...invoice, items: [], amountMinor: "100" }))
    .invoiceId;
  const results = await Promise.all(
    Array.from({ length: 32 }, () => send(hot, pay(id), key)),
  );
  assert.equal(new Set(results.map((x) => x.paymentId)).size, 1);
  const day = (
    await pool.query(
      "select (clock_timestamp() at time zone 'Africa/Accra')::date::text as day",
    )
  ).rows[0].day;
  const time = performance.now();
  const reports = await Promise.all(
    Array.from({ length: 12 }, () => send(hot, { action: "close", day })),
  );
  for (const report of reports) {
    assert.equal(report.count, 402);
    assert.equal(report.gross.GHS, String(401 * 1875 + 100));
    assert.deepEqual(report, reports[0]);
  }
  stats.closeRaceMs = ms(performance.now() - time);
  stats.final = (
    await pool.query(
      `select (select count(*) from invoices)::int invoices,
 (select count(*) from sales)::int sales,(select count(*) from payments)::int payments,
 (select count(*) from journals)::int journals,(select count(*) from postings)::int postings,
 (select count(*) from (select journal_id from postings group by journal_id having sum(delta)<>0) j)::int unbalanced,
 (select count(*) from inventory_balances where on_hand<>0)::int incorrect_stock,
 (select count(*) from closed_payments where day=$1)::int closed_today,
 (select count(*) from payouts)::int payouts`,
      [day],
    )
  ).rows[0];
  assert.deepEqual(stats.final, {
    invoices: 121633,
    sales: 25602,
    payments: 25602,
    journals: 25602,
    postings: 51204,
    unbalanced: 0,
    incorrect_stock: 0,
    closed_today: 402,
    payouts: 0,
  });
}
const { pool, close, apply } = await localPostgres({
  baseline: true,
  profile: true,
});
try {
  const start = performance.now();
  await seed(pool);
  stats.seedMs = ms(performance.now() - start);
  console.log("Seeded", stats.seed);
  stats.beforeCloseMs = await closeHistory(pool, 120);
  await pool.query("analyze closed_payments; analyze daily_closures");
  stats.before = await plans(pool);
  const balances = () =>
    pool
      .query("select * from ledger_balances order by account_id")
      .then((x) => x.rows);
  const initial = await balances();
  const size = async () =>
    (
      await pool.query(
        "select sum(pg_total_relation_size(relid))::bigint as bytes from pg_stat_user_tables where schemaname='zyra'",
      )
    ).rows[0].bytes;
  stats.beforeBytes = await size();
  await apply();
  stats.indexedBytes = await size();
  assert.deepEqual(await balances(), initial);
  const original = queries.closing;
  assert.equal((await pool.query(original, [hot.book])).rows[0].count, "100");
  queries.closing = `select count(*) from payments p where p.book_id=$1 and p.state='confirmed'
 and p.confirmed_at>=current_date-1 and p.confirmed_at<current_date
 and not exists(select from closed_payments m where m.payment_id=p.id)`;
  assert.deepEqual(
    (await pool.query(original, [hot.book])).rows,
    (await pool.query(queries.closing, [hot.book])).rows,
  );
  stats.after = await plans(pool);
  stats.afterCloseMs = await closeHistory(pool, 110);
  console.log("Plans collected");
  await pool.query("select pg_stat_statements_reset()");
  await stress(pool);
  stats.nested = (
    await pool.query(
      `select left(regexp_replace(query,'[[:space:]]+',' ','g'),100) statement,calls::int,round(total_exec_time::numeric,2) ms,shared_blks_hit::bigint blocks from pg_stat_statements where not toplevel order by total_exec_time desc limit 14`,
    )
  ).rows;
  stats.finalBytes = await size();
  console.log(JSON.stringify(stats, null, 2));
} finally {
  await close();
}
