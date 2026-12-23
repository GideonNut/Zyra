# Phase 4C · Local registration and verification

Run `npm run dev:shop` with the local PostgreSQL tools described in [Phase 4A](neon-phase-4a.md). The launcher creates a private temporary database. Keep it on loopback and use fictional details. It prints the path to the private test login file. Stop the process to discard the database and login file.

## Try the flow

1. Open http://127.0.0.1:3542 and select **Register a business**. Enter a name, unique handle, category, business type, email and phone. Address and tax ID are requested later during activation. Use fictional details such as `GHA-000000000-0` for an individual or `C000000001` for an organisation. Save the generated test code shown once on success. Use the handle and code to sign back in.
2. Open the dashboard and create an invoice. Record a manual sale before verification. Select **Enable payments** as the owner and provide your fictional tax ID and address. Reload or sign in again to see the same pending application.
3. To simulate the provider, expand **Local reviewer simulator**. Use the separate `kyc-reviewer` value from the launcher's private file. The merchant login code cannot approve an application. The simulator submits a decision without a merchant cookie and reloads the dashboard.
4. Try a decline or expiry, then retry verification. Manual sales remain available subject to the existing role, payment method, stock and business restrictions. Previously paid invoices and closed reports remain intact.

## Persistence and boundaries

Registration inserts a merchant, synthetic identity, business and verified ownership binding, test book, GHS asset, audit entry and authenticated session in one transaction. Retrying the same details with the same proof reuses the original registration. Contact details are not proof of identity. The test code is random and only its digest is stored in PostgreSQL. It is valid for the life of the local database.

The existing immutable verification session and event tables store test decisions. One owner lock serializes verification starts and decisions against payment recording. An active attempt resumes, while retries after decline or expiry get a new session. Old sessions cannot approve newer attempts. The decision reference deduplicates delivery. Audit entries contain identifiers and actions, without contact details or test codes.

Migration `0012_business_profiles` adds one optional profile per business. New local signups only need a profile when activating online payments. Existing shops and legacy imports still work without one. Enter an individual Ghana Card PIN or organisational TIN. Format checks are provisional input checks only. They do not verify tax registration, ownership or the address. The simulator never enables real collection.

The server seals the address and normalised tax ID together with AES-256-GCM, a fresh nonce and business ID and type as associated data. Only the final four tax ID characters are stored separately for the owner view. The random key lives only in the disposable shop process. Never use this key lifecycle for persistent data. Production needs durable key management, rotation and recovery before collecting real details.

No new hosted database service or environment variable is required. This is a local simulation. Production still needs a verified login provider and authoritative Didit decisions with the correct owner, environment, workflow and evidence. The simulator accepts no live documents and does not invoke Didit, Firestore, Neon or payment providers. Staff invitations are separate from merchant registration.

Run `npm run db:test-shop` to exercise registration, permissions, KYC and the HTTP cookie lifecycle.

## Official references

- [Neon connection pooling](https://neon.com/docs/connect/connection-pooling)
- [PostgreSQL INSERT and conflict handling](https://www.postgresql.org/docs/17/sql-insert.html)
- [Next.js forms](https://nextjs.org/docs/app/guides/forms)
- [Didit verification statuses](https://docs.didit.me/integration/verification-statuses) and [webhooks](https://docs.didit.me/integration/webhooks)
