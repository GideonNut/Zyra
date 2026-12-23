# Zyra · PostgreSQL schema review

**Phase 2 · Local implementation**
56 tables, five views and eight migration files. Firestore remains authoritative. This comparison comes from the repository's data models and queries. It does not describe a live database inventory.

## What changes for a merchant?

The merchant keeps a permanent ID. A business has a verified owner, its own store link and optional staff. It gets separate accounting books for testing and real payments. Changing a login or receiving address must leave earlier invoices, receipts and ownership history intact.

A customer can retry checkout several times. Zyra records every attempt and counts one sale per invoice, with optional split tenders. A CCTP burn stays pending until settlement is verified. A daily close records sales and triggers no withdrawal.

## Firestore → PostgreSQL

| Current source | Drizzle tables | Migration rule |
|---|---|---|
| merchantProfiles, merchantSignIns | merchants, identities | Map proven owner and verified aliases to one permanent ID. Never merge by contact email alone. |
| merchantSessions | No import | Keep current login during migration. Issue fresh sessions at the later auth cutover. Generate Better Auth's own tables then. |
| brands, companyOwnership | businesses, staff | Preserve slug and registration instance. Flag missing or conflicting ownership. Staff roles are new. |
| merchantProfiles.didit_* | kyc_sessions, kyc_events | Keep workflow, mode and session. Recheck provider decisions. Sandbox approval never enables live payments. |
| companyAddresses | business_addresses | Preserve primary flags and distinguish physical addresses from blockchain routing. |
| brands.payment, stellarTestnetMerchantWallets | wallets | Keep network, receiver and custody reference. Preserve existing encrypted backups separately. Do not copy wallet secrets into settings or regenerate keys. |
| brands.inventory.items | products, stock_movements | Preserve SKU and fractional pricing. Import a verified opening stock count once. |
| companyInvoices, mobileMoneyInvoices, cryptoInvoices | invoices, invoice_items | Reconcile by provider reference, link ID and verified business. Preserve line totals, including manual sales. Hold ambiguous or ownerless records for review. |
| stellarPaymentLinks, thirdwebPaymentLinks, paymentLinkBreakdown | payment_links | Retain original link IDs, memo, receiver, base and fee in native units. Keep public URLs working. |
| paystackAttempts, manual sales | payments | One row per attempt. Scope provider references by provider account and test/live mode. Keep protected checkout payloads outside general metadata. |
| cctpTestnet, cctpPublic | settlements | Preserve source chain, payer, scan cursor, burn, mint and retry state. Never replay a transfer during import. |
| stellarRegistry | stellar_receipts | Preserve receipts for reconciliation. A receipt alone must never create a second sale. |
| zyraTestnetInvoiceRegistry | invoice_registry | Keep contract references, terms and outstanding registry jobs separate from settlement status. |
| paymentWorkerLeases | worker_leases | Recreate expired leases after workers drain. Preserve durable job cursors. |
| merchantReports/{owner:slug}/days | daily_closures, closed_payments | Preserve snapshots by Ghana business date. Count each confirmed payment once. Late confirmations roll forward. |
| globalSettings, contact-interests | platform_settings, contact_interests | Allowlist permitted fields and separate private credentials and contact information. |
| New financial records | books, assets, ledger_accounts, journals, postings | One currency or network-specific asset per journal. Use a verified opening date and reconcile to provider statements. |
| New operational records | provider_events, import_map, audit_events | Deduplicate callbacks, retain source paths and digests, and log actions without raw secrets. |
| Future withdrawals | beneficiaries, payouts | Store recipient tokens and request, approval and provider references. Execution is deferred. |
| New refund tracking | refunds | Scope partial refunds to a confirmed payment. Count outstanding and completed requests against the original amount. |
| New provider reconciliation | reconciliation_items | Compare each signed statement line with one ledger posting. Keep unmatched lines and differences for investigation. |

## Phase 2B and 2C additions

Phases 2B and 2C added 22 tables to the original 33. Phase 2D added kyc_sessions. See [the relationship review](neon-phase-2d.md). The application still runs on Firestore. All SQL below is intended for a fresh database before importing data.

| Current workflow | New tables | Behaviour |
|---|---|---|
| Platform administration and ownership | admin_users, roles, permissions, role_permissions, staff_invitations, merchant_restrictions | Business and platform scopes, expiring invitation digests, audited restrictions. Keep platform subjects independent of merchant logins. |
| One business inventory | branches, inventory_locations, product_categories, product_variants | Create an opening location per store. A variant has its own product, SKU, barcode and prices. The minimum quantity applies to each location. |
| Manual stock changes | stock_adjustments, stock_transfers | Record reasons and signed quantities. A transfer writes both movements together. The inventory_balances view includes zero stock. |
| Purchasing | suppliers, purchase_orders, purchase_items | Place a draft order, then receive it in full once. Partial deliveries are deferred. |
| Customer details on invoices | customers | Keep the historical invoice snapshot alongside an optional customer link. Avoid merging on name alone. |
| Sales dashboard and daily reports | sales, cashier_shifts, expenses | One fulfilment per invoice. Separate shifts from business-day closing. Keep expense receipts and stable event keys. |
| Sale deletion and corrections | sale_returns | Record a reason, line quantity, credit note, amount and restock decision. Keep the original sale. |
| Invoice communications | invoice_reminders, recurring_invoices | Store schedule and channel. Sending and generation workers are deferred. |

### Access model

| Role | Default capabilities |
|---|---|
| Superadmin | Platform management, compliance and finance review |
| Compliance | Review and impose or lift restrictions |
| Finance | Financial review |
| Owner | All seeded merchant capabilities including staff management |
| Manager | Sales, returns, stock, reports, expenses and shifts |
| Cashier | Read stock, read and create sales, close shifts |
| Inventory | Read and manage stock |
| Viewer | Read reports |

The owner comes from verified business ownership. Resolve the authenticated identity on the server before calling can_staff or can_admin. SQL checks on adjustments, shift opening and restrictions use the supplied actor. The helpers do not authenticate callers, filter arbitrary reads or replace database grants. Enforce tenant scope, validate the actor on every route and restrict direct table access before cutover. No permission grants balance edits. Check unrestricted alongside KYC and other policies before starting payments or withdrawals. Already received money still needs reconciliation.

### Sale lifecycle

1. Store a draft, quotation or issued invoice. Existing invoices default to issued. The face amount stays fixed. Reissue if it changes. For itemised invoices, line totals less discount plus tax must match the face amount.
2. Record each tender separately. Cash tendered may exceed the applied amount. Compute change as the difference. invoice_balances reports gross confirmed collections and remaining face value. Refunds and credit notes remain separate and need net reporting before customer statements go live.
3. Full confirmation inserts one sale and deducts product lines in the same transaction. Explicit credit sales require a customer and due date. They consume stock immediately. Later collection cannot consume it again. Stock is not reserved for drafts or deposits.
4. For local cash sales, execute the confirmation and postJournal on the same Drizzle transaction. The integration test demonstrates rollback and retry. For external payments, persist provider evidence independently and route stock shortages to review. A database rollback cannot undo a real charge. Define reservation or exception handling before enabling checkout.
5. Record returns against sold quantities. Restock only resalable items. Issue any financial refund through its own approval and journal process. The current caps limit quantities, gross line values and total invoice value. Allocate taxes and discounts per return before automating refunds.

### Migration boundaries

Use the eight migrations on empty PostgreSQL. Migration 0004 requires locations on stock movements. A populated Phase 2A database would need an explicit location backfill and review of existing confirmations before applying it. For Firestore imports choose a reconciled opening date and avoid replaying historical stock deductions on top of opening counts. Map original payment methods to tenders and maintain a stable external reference for each attempt. Reconcile split receipts by payment and count product sales by sale ID.

## How a sale balances

Assume the merchant bears a GHS 2 processing fee on a GHS 100 card sale. This is the merchant's accounting view. The fee is illustrative.

| Entry | Debit | Credit |
|---|---:|---:|
| Processor receivable | 98.00 | — |
| Processing fee expense | 2.00 | — |
| Sales income | — | 100.00 |
| **Total GHS** | **100.00** | **100.00** |

For manual settlement, debit available processor funds GHS 98 and credit the pending processor receivable GHS 98 in a new journal. Sales income stays GHS 100. Cash and direct merchant wallet receipts use the corresponding asset account. They do not create a Zyra payout obligation.

- Store GHS in pesewas. The example deltas are +9800, +200 and −10000. Use integer strings or bigint, with the asset's own decimals. Never sum GHS with USDC or combine units from different chains.
- The SQL checks require a fixed count of at least two distinct accounts, a zero sum and consistent book and asset. A payment-linked journal must match a confirmed payment's gross amount.
- Use postJournal inside the transaction that confirms the payment. The database blocks duplicate event keys per book and duplicate payment links to journals. A unique conflict must be reconciled to the original event before treating it as a successful retry.
- Correct errors with a new journal that exactly negates the original. Record a replacement under a new event key. A successful partial refund uses its own request and journal. Chargeback workflows remain open.
- The ledger_balances view reports account balances. merchant_balances groups the three designated asset accounts per book and asset. Keep cash and externally held wallet funds outside those buckets.

## Local balance example

| Event | Pending GHS | Available GHS | Reserved GHS |
|---|---:|---:|---:|
| Charge confirmed after fees | 98 | 0 | 0 |
| Provider settlement verified | 0 | 98 | 0 |
| First GHS 70 hold | 0 | 28 | 70 |
| Concurrent GHS 70 hold rejected | 0 | 28 | 70 |
| First hold released | 0 | 98 | 0 |

Create one asset account for each bucket in a managed book. Use postJournal for the original sale and moveFunds for settle, reserve and release inside a Drizzle transaction. Use stable provider event keys and READ COMMITTED. The guards lock accounts or the original payment before calculating remaining funds. The local suite uses node-postgres. A future interactive transaction needs a transaction-capable connection, such as a pg pool or Neon WebSockets. The existing HTTPS health check remains unchanged.

The reconciliation_status view classifies statement lines as matched, unmatched or mismatch and reports the signed difference in native units. Namespace provider identifiers by account and environment. This first version assumes one statement line per posting. Batch settlements will need allocation rules.

A payout or refund journal references one successful request and matches its gross amount. A reference alone does not prove merchant approval. Before enabling withdrawals, verify approvals independently, bind holds to individual requests, reconcile provider callbacks and handle failures atomically. No provider requests, automatic withdrawals or live balance changes occur here. Audit triggers block ordinary modification. Independent archiving and production role restrictions are deferred to launch.

## Decisions before migration

1. **Full payment by default.** Enable allow_partial for split tenders and instalments. Confirmed payments cannot exceed the face amount. Reconcile overpayments separately.
2. **One verified owner per business.** Use a private personal scope for verified personal invoices. Review ambiguous legacy businesses. Do not assign them to a default merchant.
3. **Accounting boundary.** This draft models merchant books. Agree on fee ownership, in-transit funds, refunds, FX and any separate Zyra corporate accounts before importing financial history.
4. **Controls before production.** Use a separate migration owner and least-privilege application role, enforce tenant membership on all reads and writes, secure recovery and restrict access to sensitive fields. Composite keys enforce consistency, not read permissions. Triggers do not protect against the database owner. Require verified provider events and an atomic confirmation workflow. Independent wallet approval remains separate.

## Proposed rollout

1. Review this schema with Gideon. Keep this phase offline. The Drizzle config contains no connection URL.
2. After approval, inventory Firestore read-only and prepare a repeatable importer. Map full source paths, normalize amounts exactly and produce an exception list. Preserve existing wallet material and registry credentials separately.
3. Rehearse on an isolated Neon branch only after approval. Use a direct migration connection. Compare counts, invoice references, ownership, pending jobs, per-asset totals, fees and daily closes. Check independent backups and restoration.
4. Keep Firestore authoritative while comparing reads. Before cutover pause writes and workers, buffer callbacks, apply the final delta and reconcile. Resume one writer only. After new writes, reconcile and replay the delta before any rollback.
5. Move authentication and wallet custody separately. No automatic payouts.

## Local checks

Use Node 24 and a local PostgreSQL 17 installation as a non-root user. Set PG_BIN to the folder containing initdb and pg_ctl when they are outside PATH.

    npm run db:check
    npm run db:test

The suite creates a disposable Unix-socket-only cluster, runs the Drizzle migrations twice and uses synthetic records. It never uses DATABASE_URL. Migrations 0000, 0002, 0004 and 0006 define the Drizzle tables. Migrations 0001, 0003, 0005 and 0007 add SQL triggers and views. Keep all eight in order. Drizzle snapshot checks alone do not validate custom SQL.

## Sources

Repository evidence includes src/lib/firestore.ts, brand-storage.ts, address-to-company.ts, the invoice storage modules, merchant, cctp, invoice-registry, transaction-registry.ts and src/app/api/sales/route.ts.

[Neon and Drizzle](https://neon.com/docs/guides/drizzle) · [Drizzle generation](https://orm.drizzle.team/docs/drizzle-kit-generate) · [PostgreSQL constraint triggers](https://www.postgresql.org/docs/current/sql-createtrigger.html)

[PostgreSQL row locks](https://www.postgresql.org/docs/current/explicit-locking.html) · [Neon serverless driver](https://neon.com/docs/serverless/serverless-driver)

[Drizzle constraints](https://orm.drizzle.team/docs/indexes-constraints)
