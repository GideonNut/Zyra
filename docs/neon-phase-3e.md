# Phase 3E · PostgreSQL merchant writes

The existing Neon project and its isolated `zyra-phase-3c` branch were reused. No new organization, database project, persistent SQL functions or production configuration are required. Firestore remains the app's normal write destination. No browser workflow has been switched over.

## Tests

- `npm run db:test-writes` creates disposable PostgreSQL using the existing Drizzle migrations. Use Node 24 and PostgreSQL 17 with the binaries on PATH or set PG_BIN. Tests commit synthetic records locally, exercise concurrent sessions, then remove the cluster.
- `npm run db:verify-writes` checks the Neon organization, project, default branch, development branch and database endpoint using the existing cloud environment. It runs the same SQL against the development branch in a single HTTPS transaction with an unconditional final rollback. Only the expected rollback code counts as success. A second read checks that the synthetic merchant and book are absent. It needs no real merchant or payment information.
- Existing regression commands include `npm run db:test`, `npm run db:test-import` and `npm run db:test-reads`.

## Development integration

The separate POST handler at `/api/merchant/rehearsal` is available only in local Next.js development with `ZYRA_REHEARSAL_WRITES=1` and the server-only `ZYRA_REHEARSAL_DATABASE_URL` pinned to the development endpoint. It returns 404 by default, in production and on Vercel. The comparison flag does not enable writes. Do not use the general DATABASE_URL. The handler commits sandbox commands, unlike the rollback-only Neon test.

A same-origin JSON request needs an existing merchant session, a matching Firestore company binding and the corresponding active PostgreSQL owner identity. The target must have a test book with GHS, explicit writeSandbox opt-in, no provisional ownership marker and the appropriate permissions. No existing merchant was opted in. Use isolated fixtures for testing. Only the automated tests seed synthetic KYC evidence.

Every request contains a slug, a fresh UUIDv4 key and a command. Reuse the same key and payload after a timeout. Never retry a failed PostgreSQL write against Firestore. The database locks the test book and checks the immutable audit event for duplicate requests.

| Command | Effect |
| --- | --- |
| product | Add SKU, name, integer price in pesewas and optional cost |
| adjust | Record signed stock movement with a reason, up to six decimal places |
| invoice | Issue a GHS invoice before KYC. Verify itemized totals against the catalogue. Empty items support a custom amount |
| record | Require enabled tender, approved test KYC for the configured workflow and no active payment restriction. Record cash or manual MoMo, deduct stock once and post a balanced journal |
| close | Save immutable day membership and GHS totals in pesewas. Carry late receipts to the next open day. No withdrawal or payout |

A temporary PostgreSQL function executes these steps under the caller's database privileges. It is created and dropped in the same READ COMMITTED transaction. This keeps conditional steps atomic on the Neon HTTPS driver. Database constraints run before commit.

## Before a cutover

The comparison branch contains limited historical data. Regular merchant pages still write to Firestore. The sandbox command path has no real provider settlement, KYC synchronization, customer checkout or wallet movement. Manual MoMo is a merchant record only. Test the user interface against fully isolated authentication and sandbox data before routing any merchant traffic. Review database privileges and the per-command temporary function overhead before production deployment.

[Neon serverless driver](https://neon.com/docs/serverless/serverless-driver) · [PostgreSQL locking](https://www.postgresql.org/docs/current/explicit-locking.html) · [Drizzle transactions](https://orm.drizzle.team/docs/transactions)
