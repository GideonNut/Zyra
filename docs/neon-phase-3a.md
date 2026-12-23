# Zyra | Phase 3A local migration rehearsal

**Decision — synthetic rehearsal passed. Live migration remains on hold.**

This is a normalized snapshot importer for an empty, disposable PostgreSQL 17 database. It contains no Firestore reader, cloud destination, credentials, wallet signer, payment worker or provider API requests. No deployed application flow changed.

## Results

| Measure | Synthetic result |
|---|---|
| Source documents | 21, mapped by full document path |
| Merchant books | 1 private and 1 company, both test |
| Payment attempts | 8, including 6 confirmed and 2 pending |
| Confirmed gross | GH₵94.75, 1.25 Stellar USDC and 2 Base USDC |
| GHS breakdown | GH₵87.50 company plus GH₵7.25 personal |
| GHS fees | GH₵1.25 |
| History | 6 sales and 6 balanced journals |
| Closing report | 5 company payments, checked per asset |
| Inventory | 4.75 reconstructed units less 1.50 units sold leaves 3.25 |
| Preview | All checks ran and the transaction rolled back |
| Repeat | Zero additional records |
| Concurrency | One commit and one unchanged result |
| Local tests | 14 migration and 32 database tests passed |

## Run in the repository

Use Node 24 and PostgreSQL 17 as a non-root user. If initdb and pg_ctl are outside PATH, set PG_BIN to their directory. With the repository dependencies already installed, run from the root.

```sh
npm run db:check
npm run db:test
npm run db:test-import
npm run db:rehearse
```

The shared local helper creates a fresh cluster with a private Unix socket, peer authentication and TCP disabled. It runs the Drizzle migrations, stops PostgreSQL and removes the temporary cluster after the run. The runner accepts no external connection URL. A commit here lasts only for the lifetime of the disposable cluster. Each new CLI invocation starts empty.

## What the scripts do

1. **synthetic.mjs** generates a test-only set of document paths with invented identifiers. This is a normalized contract. It is not a raw Firebase export.
2. **normalize.mjs** checks strict document shapes, verified ownership and registration instance, amount precision, mirror agreement, wallet routing and settlement evidence. Unsupported or ambiguous records stop the batch. Source values must use strings for numeric amounts. Cash and manual MoMo use major units. Paystack and crypto amounts use atomic units. This rehearsal expects globally distinct payment references.
3. **import.mjs** takes a transaction-level advisory lock, writes identities, KYC, business scopes, inventory, wallets, invoices, receipts, settlement and registry references, journals and closed days. The map contains one row per source document plus an internal manifest. Reordered input keys are harmless. Changed snapshots or changed target rows stop replay. Whole-database fingerprints are suitable only for this small rehearsal.
4. **0008_historical_sale_times.sql** preserves confirmed sale time and the corresponding stock movement time. Journal recording time remains the import time. The importer reconstructs an opening balance from the closing count plus all imported item quantities. This is a balancing assumption for a synthetic period without other movements. It cannot reconstruct actual purchases, losses or earlier stock history.
5. **rehearse.mjs** runs preview, commit and replay. Database checks include deferred constraints, per-payment income, fees, timestamps, stock counts and zero pending, available and reserved withdrawal balances. A duplicate transaction, missing closure member, wrong total or orphan job rolls back the whole batch.

## Before any live read or cutover

- Phase 3B requires separate approval. Compare actual collection names, field types, legacy records, payment references, ownership evidence and dates against this contract. No live inventory has taken place.
- Add a reviewed extraction layer and exception report. Do not send raw Firestore exports to this runner. Unmapped areas include historical staff, settings, contacts, unclaimed businesses, raw checkout payloads, pending wallet provisioning, independent registry receipts, older CCTP layouts and arbitrary networks. Sessions and secret material stay outside the snapshot.
- Verify each historical denomination, fee ownership, provider ID namespace and stock cutoff. The fixture assumes merchant-borne known fees. Unknown fees remain null. The books record historical receipts without increasing withdrawal balances. Reconcile against provider statements before opening balances.
- The fixture retains test recovery cursors and registry references without broadcasting. Rehearse duplicate handling, outstanding job recovery, historic day snapshots, disputed charges and net returns using redacted samples before cutover. No approval, wallet or on-chain evidence was independently verified.
- Rehearse batches and incremental changes separately. The present importer rejects changes to a completed snapshot. It has no live delta sync or production rollback after cutover.

## Official references

[Neon and Drizzle](https://neon.com/docs/guides/drizzle) · [Drizzle transactions](https://orm.drizzle.team/docs/transactions) · [PostgreSQL deferred constraints](https://www.postgresql.org/docs/current/sql-set-constraints.html) · [PostgreSQL transaction locks](https://www.postgresql.org/docs/current/explicit-locking.html)
