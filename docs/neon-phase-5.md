# Neon import and hosted test mode

The production Neon branch contains the Drizzle schema, Better Auth tables and a point-in-time import into test books. Neon is the default. Git deployment does not run migrations or copy environment secrets.

## Reconciliation

Use Node 24 with local private configuration. Run `node --env-file=.env.local --import tsx scripts/migration/production.mjs` and then the equivalent command for `scripts/migration/paint.mjs`. With the imported schema present these commands read and verify the source projections, migration hashes and operator-confirmed assignment. They never write to Firestore. On an empty target, the initial scripts require PG_BIN with PostgreSQL 17 and default to a rollback. The explicit apply path is pinned to the existing project branch. A changed snapshot requires separate delta reconciliation.

The operator-confirmed store shares the existing verified owner. Its migration review rows remain historical evidence. They are never included in sales or balance queries. The other five unresolved businesses are excluded and their handles reserved. Review rows for unassigned payments, links, fees and registry events are partial projections and have no settlement authority. Existing personal accounts, login sessions, custody secrets, identity decisions and provider jobs are not recreated.

## Hosted verification

Use test credentials only. Cash and manual MoMo are separate from online receipts. Paystack requires a test secret and a charge.success webhook at /api/paystack/webhook. Base Sepolia USDC pays the verified staging account. Stellar uses CCTP and requires the testnet relayer, CCTP_ENABLED=true, the existing registry keys and CRON_SECRET for recovery. Do not switch these books to live money.

- Set pooled `DATABASE_URL` for the imported database, `BETTER_AUTH_URL` to the exact HTTPS origin without a trailing slash, `BETTER_AUTH_SECRET` to a stable random secret and `ZYRA_PROFILE_KEY` to a separate 32-byte random key encoded as 64 hexadecimal characters or 44 standard padded Base64 characters. Preserve this key across deployments to retain access to encrypted test profiles.
- Any valid email can request a sign-in code. Only verified users can register. Use the [email configuration](neon-phase-4d.md), Didit sandbox settings and [Crossmint staging configuration](neon-phase-4e.md). The team screen grants access to invited staff on verified sign-in within 48 hours. No invitation email is sent. Changing or removing a role revokes existing staff sessions.
- After email verification, returning owners can prove control of the original Thirdweb account once. The signature binds the origin, owner, business classification, authenticated user, email and a five-minute challenge. Only imported owners with no previous Better Auth link can use this flow. The owner can switch between eligible shops. Do not use a contact address as sole proof.
- Use fictional verification data. Test registration, switching businesses, stock, itemized invoices, manual payments, closing and the admin overview. Live checkout, personal wallets and KYC history still need independent reconciliation before a full traffic switch. Do not combine balances across environments.

## References

[Neon branching](https://neon.com/docs/introduction/branching) · [Neon drivers](https://neon.com/docs/serverless/serverless-driver) · [Firestore snapshot reads](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/runQuery) · [Better Auth OTP](https://better-auth.com/docs/plugins/email-otp) · [Better Auth rate limits](https://better-auth.com/docs/concepts/rate-limit) · [Thirdweb ownership proof](https://portal.thirdweb.com/references/typescript/v5/verifyEOASignature)

## Online receipts

Run `node --env-file=.env.local --import tsx scripts/migration/checkout.mjs` for a rollback rehearsal. Use `--apply` only after reconciling the source and old history. The script checks the branch and all prior migration hashes. No app request runs DDL.

- Use the Paystack test account’s `PAYSTACK_SECRET_KEY`. If a dedicated webhook signing secret has been generated in Paystack, set `PAYSTACK_WEBHOOK_SECRET` to it. The application then requires the timestamped signature. Otherwise it verifies the legacy signature. Both paths re-query the provider. InlineJS v2 opens the payment popup using the server-issued access code. The popup callback triggers verification and the invoice stays unpaid until the server confirms it.
- The staging wallet must belong to the verified business. Legacy public receivers and held payment records are historical, never payment instructions. Base Sepolia checkout uses Thirdweb for direct test USDC and binds a unique reference in calldata. It waits for the finalized block and a matching transfer log. Stellar checkout uses Circle's Base Sepolia to Stellar testnet route. A burn or attestation alone cannot settle the receipt. Keep the existing relayer, registry keys, thirdweb client ID and scheduled payment endpoint.
- Dashboard refresh and the scheduled worker retry pending verifications. Refunds and withdrawals remain out of scope. A confirmed journal records provider fees separately. Closing a day never converts USDC to cedis.

[Paystack verification](https://paystack.com/docs/payments/verify-payments/) · [Paystack webhook authentication](https://paystack.com/docs/payments/webhooks/) · [Circle Stellar integration](https://developers.circle.com/cctp/references/stellar)

## Merchant roles (migration 0018)

Run `node --env-file=.env.local --import tsx scripts/migration/roles.mjs --check` to verify the pinned Neon branch and migration hashes and count existing assignments. Without a flag, the command rehearses the schema change in a transaction and rolls it back. For release, coordinate the database migration and app deployment. Drain old app traffic, run the same command with `--apply`, deploy the matching build and verify the team page before reopening traffic. The previous app expects the old database roles. Git pushes alone do not install this schema.

- Ownership stays on the business record. Only the Owner manages Admin access, payment settings and KYC. Platform Superadmin remains separate.
- Manager becomes Admin. Admins can manage Staff and ordinary business details, review activity, manage inventory and close sales. Suspending, removing or replacing an Admin cancels their unclaimed invitations. Existing Staff retain independent access.
- Cashier becomes Staff. Staff manage inventory and see and record only their own invoices. The original creation event determines authorship. Invoices without one remain visible to the Owner and Admin.
- Existing Viewer and Inventory assignments retain their restricted permissions. Only the Owner can replace them. New invitations offer Staff or Admin. Pending invitations keep their original expiry and verified-email requirement.
- Suspension and removal end business sessions immediately. Reactivation requires a new session. Sales and audit events survive removal. Reinstating a removed member requires another invitation.

Run `node --import tsx --test tests/merchant-roles.test.mjs` with local PostgreSQL binaries available through PG_BIN to rehearse the upgrade and exercise team permissions.

## Stock and invoice terms (migration 0019)

Apply 0019 after 0018 and before releasing the dashboard. It replaces the merchant write function and uses the existing product, invoice and receipt tables. New commands check the function result and roll back if the database still uses the old function.

Run `node --env-file=.env.local --import tsx scripts/migration/shop-terms.mjs --check` to verify the branch and migration hashes. Omit the flag for a transactional rehearsal with rollback. Use `--apply` for an authorized release and repeat `--check`. Once partial payments exist, keep the new reporting and close logic in place. Older readers assume a payment completes the invoice.

Cedi invoices support a fixed or percentage discount. The merchant enters a tax rate which applies to the discounted amount. Discounts and tax round independently to the nearest pesewa. The rate is a merchant choice and the calculation does not determine tax obligations. Only cash and manual MoMo invoices with partial payments enabled accept instalments. Each receipt belongs to one daily close. Stock moves and gross profit appears when the full balance clears. Stock is not reserved during partial payment. Reminders open a draft for the merchant to review and send.
