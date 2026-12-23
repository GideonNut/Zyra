# Phase 3B.1 | Legacy data rehearsal

The offline adapter in scripts/migration/legacy.mjs translates projected legacy company, inventory and fiat records to the test-only Phase 3A snapshot. The entry point npm run db:legacy uses invented records only. It has no Firestore or Neon connection. Run with Node 24 and PostgreSQL 17, with PG_BIN set to the PostgreSQL binary directory if necessary.

## Input and decisions

Pass adaptLegacy an object of collection names mapped to arrays of projected records. Each record needs its original Firestore document id in id. A brand needs its name, slug, server creation time in created, registrationId and createdAt when available, and inventory.items. Include ownership records with owner, instance and verifiedAt, plus matching profiles. Include invoice reference, timestamps, currency, amount, method, companySlug where applicable, selected items and relevant payment metadata. Do not pass raw snapshots, customer details or secrets.

- The returned snapshot is null if nothing qualifies. Never substitute an owner from the receiver, business name or email. The exceptions list contains source paths and reason codes for local review. Treat these paths as private. The CLI prints aggregate counts only.
- Require a unique slug, a matching owner profile and the original registration instance. For older brands, reconstruct the Firestore instance from the original ID, seconds and nanoseconds. A profile and business association alone do not establish ownership. Review any records predating the registration.
- Hold all sales and products of an affected business together. Preserve original document IDs in import_map and item IDs in product details. Unrelated verified businesses can proceed in the same rehearsal.
- Leave absent SKUs and unknown costs null. The old form could record a missing cost as zero. Treat zero with no catalogue cost as unknown pending review. Keep an explicit known zero. Reconcile decimal quantities in millionths and GHS in pesewas. Keep the recorded line name when present.
- Preserve the payment time. When the receipt was saved after payment, use payment time as the invoice effective time. Keep the unmodified source for provenance. The opening quantity is reconstructed for testing and requires physical stock reconciliation before cutover.
- A personal MoMo payment requires an independently verified owner, test domain, matching amount units and distinct provider receipt. This validates local evidence only. It does not query Paystack. Quarantine legacy crypto links, fees, custody data, unmatched registry entries and demo jobs separately. Other unsupported records are flagged.
- This adapter covers the projected fields above. It is not a general export tool, live synchronization job, or a mechanism for proving ownership. Historical branding, confidential records, KYC, provider verification and encrypted custody require their own reviewed mappings.

## Local checks

Run npm run db:test-import, npm run db:test and node --test tests/inventory-report.test.mjs. The simulation changes only invented ownership evidence between runs. No production data is included in the fixture. The tests exercise stale bindings, duplicate slugs and receipts, mismatched owners, missing costs, exact amounts, rollback, original source paths, timestamps and idempotent replay.

[Firestore reads](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/runQuery) · [Neon and Drizzle](https://neon.com/docs/guides/drizzle) · [Drizzle transactions](https://orm.drizzle.team/docs/transactions)
