# Phase 3F · Zyra PostgreSQL performance review

**Decision** Keep the production switch off. The local test passed the financial and concurrency checks. Real merchant latency still requires an isolated end-to-end run with application authentication, network overhead and payment callbacks.

## Reproduce the local tests

Use Node 24 and PostgreSQL 17 with pg_stat_statements installed. Set PG_BIN to the directory containing initdb and pg_ctl if they are outside PATH. Run as a regular user.

- `npm run db:benchmark` creates an isolated cluster with peer authentication on a private Unix socket and TCP disabled. It applies migrations 0000–0008, seeds 13 synthetic shops, measures the baseline, applies 0009–0010, then repeats the plans and runs concurrency checks. It closes and removes the cluster. No credentials are needed.
- `npm run db:review-indexes` screens every index and foreign key in a separate disposable cluster.
- `npm run db:test-writes` covers rollback, KYC, inactive permissions, exact prices, repeated payments and the race between a receipt and daily closing.
- `npm run db:verify-writes` is a separate, **remote development** check. It verifies the pinned Neon endpoint and migration history, applies pending migrations inside a transaction, exercises a synthetic shop and forces rollback. No persistent deployment was made. Firestore and Neon production were excluded.

## Dataset and workload

The local run bulk-loaded 120,000 invoices across one shop with 60,000 and twelve with 5,000 each. The seed included 24,000 paid sales and 48,000 postings. The bulk load took 20.36 seconds. Eight concurrent workers then issued and paid new itemized cash invoices in two database transactions per sale. These timings include local client and database work. They exclude HTTP, Vercel, Neon startup and provider latency.

| Eight workers | Sales | Sales/s | Median | p95 |
| --- | ---: | ---: | ---: | ---: |
| 12 shops, original book lock | 1,200 | 549 | 12.75 ms | 22.58 ms |
| 12 shops, narrower locks | 1,200 | 509 | 13.66 ms | 25.08 ms |
| One shop, original book lock | 400 | 149 | 51.49 ms | 73.20 ms |
| One shop, narrower locks | 400 | 308 | 24.24 ms | 42.25 ms |

These are individual runs on a shared four-CPU environment. The busy shop improved while the distributed run slowed by about 7%. Retest the distributed workload over a longer interval before claiming a general throughput improvement. The largest remaining contention came from deliberately competing for one product. The product lock prevents negative inventory.

## Query plan results

The table shows median execution time over five warm EXPLAIN (ANALYZE, BUFFERS, TIMING OFF) samples after one warm-up. Queries ran against the same local data. The closing measurement isolates receipt selection for 100 payments on a day with no preceding closed day. It excludes writing the report.

| Query | Before ms | After ms | Shared blocks before → after |
| --- | ---: | ---: | ---: |
| Latest 50 invoices | 0.028 | 0.046 | 5 → 5 |
| Reference lookup | 0.021 | 0.025 | 4 → 4 |
| Imported invoice mapping | 28.439 | 0.036 | 2,186 → 8 |
| Daily confirmed total | 7.329 | 0.056 | 534 → 6 |
| Ledger balances | 14.636 | 6.985 | 547 → 467 |
| Closed day membership count | 0.098 | 0.055 | 9 → 3 |
| Closing receipt selection | 63.025 | 0.369 | 12,575 → 15 |

The original dashboard and reference indexes already handled these queries efficiently. Migration 0009 adds indexes on the import destination, confirmation time for confirmed payments, and closed day membership. Together they added 8.75 MiB to this fixture. The catalog check found 139 valid indexes, 123 unique and no identical definitions by the script's comparison. Of 116 foreign keys, 34 lack a nonpartial index starting with any referencing column. These are review candidates, especially returns, audit history and invoice items. Adding all of them would increase write cost. The screen does not establish that every existing index is optimal.

Migration 0010 scopes ledger summation to the selected accounts. It computes the contiguous closed-day range once, checks new members per statement and retains the deferred exact count. Inserting 1,000 historical memberships over ten days took 159 ms before and 65 ms after on separate comparable batches. The comparison adapter fetches only the requested data and declines oversized comparisons at 501 rows. Firestore still supplies the complete response. It still needs pagination before cutover. Admin analytics reuses one crypto invoice fetch.

## Correctness

- Exactly one of 32 competing receipts acquired the last item. The other 31 failed with a constraint error. Thirty-two identical retries returned a single payment ID.
- Twelve concurrent closes agreed on 402 receipts and GH₵7,519.75. A separate test held a receipt transaction open and confirmed that closing waited for it.
- Final totals were 121,633 invoices, 25,602 sales, 25,602 payments, 25,602 journals and 51,204 postings. Every journal balanced, all expected stock counts matched and there were zero payouts.
- This exercise used manual receipts. It made no real payments and did not validate external provider delivery or settle money.

## Deployment and cost

The write endpoint remains development-only. Migration 0010 replaces per-request temporary functions with an invoker-rights function. Public execution is revoked. Only a trusted server role should receive the needed grants because the server authenticates the principal. Apply both migrations before enabling the new command path on a branch. The Phase 3C importer stays pinned to its original nine migrations. Review index creation locks and plan a separate online rollout for a populated live database.

Use a direct URL for migrations and the pooled endpoint for application work. Neon HTTP batches run at READ COMMITTED with transaction-level locks. Keep the same request UUID after an ambiguous response. The local pool allows ten connections, so the 32-way races include queuing. Test serverless concurrency, cold starts and pool waits on the development branch before sizing production.

The final local Zyra relations occupied approximately 143 MiB including indexes. This excludes other projects, restore history, WAL and unmodeled provider data. Published Neon Free allowances at review time include 100 CU-hours, 1 GB of storage and 5 GB of egress per project. Launch lists $0.106 per CU-hour and $0.35 per GB-month for database storage. At 0.25 CU running continuously for 30 days, 180 CU-hours would cost $19.08 in Launch compute alone. Actual spend depends on active time, autoscaling and other usage. No Neon bill can be inferred from local throughput.

[Neon query performance](https://neon.com/docs/postgresql/query-performance) · [Neon pooling](https://neon.com/docs/connect/connection-pooling) · [Neon pricing](https://neon.com/pricing) · [PostgreSQL EXPLAIN](https://www.postgresql.org/docs/17/using-explain.html) · [Transaction locks](https://www.postgresql.org/docs/17/functions-admin.html) · [Drizzle custom migrations](https://orm.drizzle.team/docs/kit-custom-migrations)
