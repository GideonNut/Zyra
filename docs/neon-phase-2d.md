# Zyra | Phase 2D review

**Decision — proceed with synthetic import rehearsals only. Hold live migration.**

The comparison covers source code and disposable PostgreSQL 17. It establishes no facts about actual record counts, production permissions or deployed versions. No Firestore, Neon, wallet or payment-provider connection was used. The application continues using its existing storage.

## Findings reproduced locally

Before corrections, PostgreSQL accepted each of these synthetic cases. Migrations 0006 and 0007 address them.

| Case | New rule |
|---|---|
| Unrelated merchant invited a cashier | Require staff management rights for the business. Prevent edits to invitation terms and reopening revoked invitations. |
| Two owners shared one Didit session | Bind the session to one owner, workflow and environment. Permit multiple events under that binding. |
| Additional payment attached after a day was closed | Require a final payment count in the same transaction as the membership rows. Check both at commit. |
| Recipient token changed after payout request | Keep beneficiaries immutable. Use a new ID when switching destinations. |
| Same provider transaction used under different references | Constrain non-null transaction IDs per provider namespace. Use stable environment, account and chain identifiers. Normalize hash casing before writing. |
| Unrelated settlement receiver | Link a settlement through a specific payment to the invoice and payment link. Match its receiver. Require burn and mint references and confirmation together for settled jobs. |

Additional changes cover private personal accounts, fixed owner and registration bindings, actor checks for transfers and one-level product variants. Existing role checks accept an actor ID. A trusted server still has to derive it from a verified session. A reference string cannot prove a real transfer or valid approval.

## Firestore flow review and open decisions

| Area and evidence in repository | Result and action before cutover |
|---|---|
| Merchant sign-in, linked wallets and ownership — src/lib/merchant/session.ts, sign-in-link.ts, profile.ts, src/lib/company-ownership.ts | Map verified signer and aliases to one merchant. Keep registration instance and verified owner together. A private scope has no public slug and cannot delegate staff. Preserve existing login until cutover, then issue fresh sessions. Hold unresolved ownership and expired claim invitations outside active businesses. |
| KYC — src/lib/merchant/kyc.ts and gate.ts | Keep invoice creation available before approval. Require the correct provider workflow, environment, verified owner and live eligibility for checkout. Map sandbox to test. The new FK validates associations only. Never infer approval from a redirect. |
| Wallets — src/lib/merchant-wallet-store.ts and receiver.ts | Preserve the original owner and slug, including the empty personal slug. Keep reserved public keys separate from published receivers. Only import ready routes after checking network and USDC trustline. Preserve encrypted material and custody references separately. Retain explicit manual receiver precedence. Never regenerate on import. |
| Staff, admin and invitations — src/app/admin and src/lib/admin-session.ts | Platform and business roles stay separate. Define the platform identity mapping and enforce server-side tenant checks and least-privilege grants before app access. Staff invitations cannot replace company ownership claims. No admin balance-edit permission is seeded. |
| Inventory and product margins — src/components/payment-form.tsx, src/lib/brand-storage.ts | Preserve item snapshots, SKU, category, unit cost, thresholds and fractional prices. The current form multiplies effective price by quantity. Confirm whether half and quarter prices are rates or portion totals before recalculation. Preserve historical amounts and flag discrepancies. The old browser deduction is separate from manual recording. Reconcile physical counts per location. |
| Invoices, manual sales and online attempts — src/app/api/paystack/initialize/route.ts, src/lib/merchant/paystack.ts | Manual cash and skipped MoMo use major units. Paystack uses minor units. Distinguish by method and skip_payment, never by apparent magnitude. Preserve payer payload refs, original links, attempts, customer metadata and disabled methods. Keep refunds and fees separate. |
| Payment links — src/lib/payment-link-storage.ts, crypto-invoice-storage.ts, src/app/api/thirdweb/verify-payment/route.ts | Preserve original paths, base, fee, memo, receiver, token decimals and network. Keep Thirdweb checkout amount distinct from atomic units. Preserve actual excess received separately if greater than requested. Preserve historical USD valuation for admin analytics. Store transaction ID even when a link has its own reference. |
| CCTP — src/lib/cctp/jobs.ts and recovery.ts | Preserve attempt, candidate, payer, block range, recovery cursor, creation time, mint submission time and pending state. Define a typed cursor payload before import. Exclude demo jobs from merchant sales. Never replay a broadcast. Verify chain data independently. |
| Invoice contract and receipts — src/lib/invoice-registry/queue.ts and src/lib/transaction-registry.ts | Keep terms hashes, integrity data, retry attempts, next due time, original reference and receipt status. Preserve external keys outside PostgreSQL. A mirror invoice, receipt and link can describe one sale. Do not book each as income. |
| Day close — src/app/api/sales/route.ts and src/lib/merchant/report.ts | Preserve closed snapshots, unknown fees, timestamps and unpaid rows. Count each payment once, move late receipts to the next open Ghana day and count one sale across split tenders. Membership count does not validate JSON totals. Recalculate and compare per asset. Keep test and live books separate. |
| Company addresses, settings, contacts — src/lib/address-to-company.ts and src/app/api/admin | Preserve address kind, primary flags, branding, fee recipient, consent and unsubscribe data. Allowlist fields and keep private notification credentials outside JSON. |
| Future features — local schema only | Purchasing, branches, shifts, expenses, returns, credit, payouts and recurring plans need explicit application integration. No workers, funds movement or new UI were enabled. |

## Cutover blockers

1. **Historical replay.** A confirmed payment can create a sale and stock movements. Choose a cutoff and a separate history import policy. Reconcile stock, original sale times, margins and closed reports without applying sales twice. Do not default historical timestamps to import time. Rehearse twice and require identical totals.
2. **Money and stock.** A local rollback cannot reverse an external charge. Persist provider evidence before fulfilment, design reservation or review handling for shortages, and require transaction-bound journals. The schema validates linked journals but does not force every confirmation to post one. Preserve externally held crypto outside withdrawable processor balances.
3. **Identity and access.** Resolve personal and company ownership, KYC, staff, customer links, wallet readiness and secret custody. Test least-privilege server roles with independent tenants. Database owner tests do not establish production isolation.
4. **Corrections and reporting.** Replace destructive sale deletion with an explicit correction flow. Agree on historic voids, partial returns, taxes and discounts. Invoice balances show gross collections. Refunds and credit notes still need separate net reporting. Payout holds need request-level links and verified approvals before withdrawals.
5. **Reconciliation and deployment.** Define provider namespaces, stable external IDs, multi-line settlement allocations, verified opening journals, worker drain, callback replay and rollback. Never run this chain directly against populated earlier drafts without reviewed backfills. Pre-launch audit archiving remains deferred.

## Validation

The Drizzle snapshot matches PostgreSQL's 56 tables, 422 columns, ordered endpoints of 116 foreign keys and one primary key per table. All constraints were validated and five views loaded. PostgreSQL shortens long constraint names, so comparisons use ordered endpoints. The check does not compare every trigger body or prove read authorization.

Each of three fresh local runs passed 32 PostgreSQL tests. The suite applied the migration runner twice per cluster. A separate 26 existing tests passed with per-file process isolation and mocked services. One initial shared-process wallet test failed due to conflicting module mocks. Drizzle check, regeneration, TypeScript and targeted ESLint passed.

Run npm run db:test with PG_BIN pointing to a local PostgreSQL 17 bin directory. Use Node 24. The harness creates a Unix-socket-only cluster. Run the legacy tests with separate processes using node --test tests/{merchant-onboarding,admin-wallet-status,merchant-wallet,payment-methods,hybrid,recovery,cctp-worker}.test.mjs in Bash.

[Neon Drizzle guide](https://neon.com/docs/guides/drizzle) · [Drizzle check](https://orm.drizzle.team/docs/drizzle-kit-check) · [PostgreSQL constraints](https://www.postgresql.org/docs/current/ddl-constraints.html) · [Transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html)
