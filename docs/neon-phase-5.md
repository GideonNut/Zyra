# Neon import and hosted test mode

The production Neon branch contains the Drizzle schema, Better Auth tables and a point-in-time import into test books. The existing Vercel build uses its original storage until explicitly configured. Git deployment alone never runs a migration, enables this mode or copies environment secrets.

## Reconciliation

Use Node 24 with local private configuration. Run `node --env-file=.env.local --import tsx scripts/migration/production.mjs` and then the equivalent command for `scripts/migration/paint.mjs`. With the imported schema present these commands read and verify the source projections, migration hashes and operator-confirmed assignment. They never write to Firestore. On an empty target, the initial scripts require PG_BIN with PostgreSQL 17 and default to a rollback. The explicit apply path is pinned to the existing project branch. A changed snapshot requires separate delta reconciliation.

The operator-confirmed store shares the existing verified owner. Its migration review rows remain historical evidence. They are never included in sales or balance queries. The other five unresolved businesses are excluded and their handles reserved. Review rows for unassigned payments, links, fees and registry events are partial projections and have no settlement authority. Existing personal accounts, login sessions, custody secrets, identity decisions and provider jobs are not recreated. Do not route checkout or payout traffic to this test mode.

## Hosted verification

Use a dedicated environment for the hosted test build. Set both `NEXT_PUBLIC_ZYRA_NEON_TEST=1` at build time and `ZYRA_NEON_TEST=1` on the server. Omit both for the original application. The hosted test build disables the Firestore client. It replaces the dashboard, sales view and admin overview, and provides no legacy checkout fallback.

- Set pooled `DATABASE_URL` for the imported database, `BETTER_AUTH_URL` to the exact HTTPS origin without a trailing slash, `BETTER_AUTH_SECRET` to a stable random secret and `ZYRA_PROFILE_KEY` to a separate 32-byte random key in hex. Preserve this key across deployments to retain access to encrypted test profiles.
- Any valid email can request a sign-in code. Only verified users can register. Use the [email configuration](neon-phase-4d.md), Didit sandbox settings and [Crossmint staging configuration](neon-phase-4e.md). The team screen grants access to invited staff on verified sign-in within 48 hours. No invitation email is sent. Changing or removing a role revokes existing staff sessions.
- After email verification, returning owners can prove control of the original Thirdweb account once. The signature binds the origin, owner, business classification, authenticated user, email and a five-minute challenge. Only imported owners with no previous Better Auth link can use this flow. The owner can switch between eligible shops. Do not use a contact address as sole proof.
- Use fictional verification data. Test registration, switching businesses, stock, itemized invoices, manual payments, closing and the admin overview. Live checkout, personal wallets and KYC history still need independent reconciliation before a full traffic switch. Do not combine balances across environments.

## References

[Neon branching](https://neon.com/docs/introduction/branching) · [Neon drivers](https://neon.com/docs/serverless/serverless-driver) · [Firestore snapshot reads](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/runQuery) · [Better Auth OTP](https://better-auth.com/docs/plugins/email-otp) · [Better Auth rate limits](https://better-auth.com/docs/concepts/rate-limit) · [Thirdweb ownership proof](https://portal.thirdweb.com/references/typescript/v5/verifyEOASignature)
