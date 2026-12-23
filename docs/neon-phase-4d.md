# Phase 4D · Better Auth and Didit sandbox

This is an opt-in local test shop for owner registration. The Phase 4C simulator and deployed login remain separate. Use your own email and fictional business data. Never expose the server through a tunnel or upload real documents or selfies. Didit stores captured media even in its sandbox.

## Run locally

Use Node 24 and the PostgreSQL 17 tools from [Phase 4A](neon-phase-4a.md). Supply DIDIT_ENVIRONMENT=sandbox, DIDIT_WORKFLOW_ID and DIDIT_API_KEY through the shell or ignored .env.local. Use the Didit sandbox application and a user workflow with ID verification.

Choose one delivery provider in the private server environment or ignored `.env.local`.

- For Gmail testing set `EMAIL_PROVIDER=gmail`, `GMAIL_USER` to a dedicated @gmail.com address and `GMAIL_APP_PASSWORD` to the 16-character Google App Password created after enabling two-step verification. Spaces between groups are accepted. Never use the account password. The host must allow outbound TLS to smtp.gmail.com on port 465. Revoke the app password when testing ends.
- For Resend (default) set `EMAIL_PROVIDER=resend`, a sending-only `RESEND_API_KEY` and an explicit `RESEND_FROM` address on a verified domain you control.

1. Run `npm run dev:providers`. Only http://127.0.0.1:3542 is supported. The launcher creates a new disposable database. No managed Auth instance or remote database is needed.
2. Each tester enters their own email and uses their own six-digit code. Codes expire after five minutes and allow three attempts. Better Auth rate limits requests. Provider acceptance does not guarantee inbox delivery. Email mode never writes codes to the local inbox.
3. Register the business. The server binds the owner to the Better Auth user ID and requires the verified email on the form. A returning owner signs in with another code to resume their existing shop.
4. Create an invoice. Choose Enable payments, submit the fictional TIN and address and continue to Didit's hosted sandbox. The test workflow requests the approve scenario. The callback targets the same machine. If the browser leaves the shop, reopen it and select Check status. Resume verification reuses the pending session.
5. Sign out to revoke both sessions. Stop the server to discard local records, keys and inbox. Didit sandbox sessions remain with the provider.

For offline email tests, run `npm run dev:inbox` with fictional addresses. This separate mode writes the most recent code to a private temporary file, still uses the Didit sandbox and disables Crossmint. Delivery failures never switch providers or modes.

## Trust boundaries

The disposable PostgreSQL pool is required for Better Auth schema initialization. Better Auth and shop sessions must both be valid and refer to the same identity. Neither a matching contact email nor an old local login code grants access. The connected mode does not seed staff or accept reviewer codes. Use `npm run dev:shop` for simulated staff and multi-business tests.

The server requests a sandbox-only scenario and checks the returned decision's environment, user session type, workflow, vendor binding and session ID. Only Approved with approved ID evidence allows staging wallet setup. Browser callback parameters trigger a fresh server lookup. Only the optional online payment setup checks Didit. Manual receipts require no provider calls. No webhook, real money movement or government TIN lookup is configured. Any unknown status remains pending. Provider failures block online activation only.

## Tests

- `npm run db:test-providers` uses real Better Auth on disposable PostgreSQL and uses a local TLS SMTP server and simulates Didit and Resend HTTP responses, including independent logins and delivery failure.
- `ZYRA_4D_REMOTE=sandbox node --use-env-proxy --env-file-if-exists=.env.local --import tsx --test tests/provider-shop.test.mjs` creates one real Didit sandbox session for a synthetic merchant and checks pending status and resumption. No media is submitted.
- `npm run db:test-shop` covers the earlier local simulator.

## Official references

- [Neon Auth](https://neon.com/docs/auth/overview)
- [Better Auth PostgreSQL](https://www.better-auth.com/docs/adapters/postgresql), [email OTP](https://www.better-auth.com/docs/plugins/email-otp) and [sessions](https://www.better-auth.com/docs/concepts/session-management)
- [Didit sandbox](https://docs.didit.me/integration/sandbox-testing), [create](https://docs.didit.me/sessions-api/create-session) and [decision retrieval](https://docs.didit.me/sessions-api/retrieve-session)

- [Resend sending](https://resend.com/docs/api-reference/emails/send-email) and [domain verification](https://resend.com/docs/dashboard/domains/introduction)

- [Nodemailer Gmail setup](https://nodemailer.com/guides/using-gmail) and [SMTP settings](https://nodemailer.com/smtp)
