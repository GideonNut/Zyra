# Phase 4B · Merchant authentication and business access

The local shop now authenticates six synthetic identities against two businesses. Run `npm run db:test-shop` for automated checks or `npm run dev:shop` for the local UI. Use PostgreSQL 17 as described in [Phase 4A](neon-phase-4a.md). The launcher prints the location of a private, temporary login file. Choose a business at http://127.0.0.1:3542 and enter the matching test code. Restarting generates fresh codes and a fresh database. Keep the server on loopback.

## Test accounts

| Code label | Accra | Kumasi |
| --- | --- | --- |
| accra-owner | Owner | No access |
| kumasi-owner | No access | Owner |
| manager | Sales, stock, reports and closing | No access |
| cashier | Sales, stock lookup and today's close | Read-only reports |
| inventory | Stock only | No access |
| viewer | Read-only reports | No access |

[Phase 4C](neon-phase-4c.md) lets owners start verification and requires a separate local reviewer code for simulated decisions. Staff with sales permissions can record manual receipts without KYC. The audit actor is the person who performed the action. Cashiers cannot see product cost or profit. The local shop limits shift-only reporting and closing to the current Ghana business date. Viewers cannot change data.

## How access is enforced

- A random test code proves possession of a synthetic account. The launcher keeps a digest-to-subject map in memory. No live provider or outgoing email is involved. A submitted business slug selects the requested workspace and never grants membership.
- Migration 0011 adds merchant sessions and a permission-aware write function. The earlier owner-only function still checks verified ownership. The internal staff function accepts a server-resolved actor and has no public execute grant.
- The server stores only a digest of the random session token in PostgreSQL. The browser receives a one-hour HttpOnly, SameSite=Strict cookie scoped to the sandbox API. A separate public session ID binds page actions to their original context and cannot authenticate a request.
- Each request uses one database client and one transaction. Verified identity, owner, active membership, role grants and session are checked and locked through the operation. Business and test book identifiers come from the database. Role changes apply on the next request. Disabling a membership or revoking an identity ends its sessions. Re-enabling access requires a fresh sign-in.
- The API checks origin on writes and rejects extra authority fields. Switching business rotates the session. The UI clears other open tabs on sign-in and sign-out.

## Verification and limits

The local tests cover the HTTP cookie lifecycle, role transitions, cross-business invoice rejection, concurrent receipt retries, ownership review, non-owner approval rejection, membership locking, logout, expiration and revocation. Run the broader suites with `npm run db:test`, `npm run db:test-import`, `npm run db:test-reads` and `npm run db:test-writes`.

This phase leaves normal sign-in and Firestore routes unchanged. The local proof and HTTP cookie configuration are for loopback testing only. Before cutover, integrate the selected production identity verifier, require HTTPS and Secure cookies, use a restricted database role, test the hosted transaction transport and rehearse the migration on an isolated branch. No managed Neon Auth service was provisioned.

## Official references

- [PostgreSQL row locks](https://www.postgresql.org/docs/17/explicit-locking.html) and [trigger semantics](https://www.postgresql.org/docs/17/sql-createtrigger.html)
- [node-postgres transactions](https://node-postgres.com/features/transactions)
- [Next.js authentication](https://nextjs.org/docs/app/guides/authentication)
- [Neon pooling](https://neon.com/docs/connect/connection-pooling)
