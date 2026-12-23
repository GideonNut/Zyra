# Phase 3D · Development read rehearsal

Firestore remains the system of record. The default is off. The adapter ignores the flag on Vercel and in production. No environment changes are needed for deployment.

## Run the comparison

- With Node 24 and the existing cloud credentials, run `npm run db:compare`. This loads a pooled development URL into the comparison process only, checks the branch identity and compares projected Firestore documents at a single read time. Only counts are printed. It also exercises foreign owner rejection, simulated drift and flag rollback.
- Run `npm run db:test-reads` for offline API tests. These use fixture sessions, Firestore and Neon. The fixtures exercise both normal reads and failure cases without live payments.
- For interactive local testing use `ZYRA_REHEARSAL_READS=1` and a server-only `ZYRA_REHEARSAL_DATABASE_URL` for the pooled development endpoint in a private shell. Prefer a read-only role. Start the existing dev command. Keep the URL out of Git and client variables. Unset both variables and restart to roll back. Keep the existing DATABASE_URL unchanged.
- A local dev server still has normal Firestore write paths. Use the read-only comparison command when working with live credentials. The flag only changes reads.

## Coverage and limits

The dashboard company invoice list, admin revenue and recent invoice lists, brand inventory and daily report preview can use matched PostgreSQL fields. Reads require an existing authorized route. The adapter checks the pinned endpoint, branch, test book, company and merchant identity. User input cannot select admin mode. Paint Business is provisional and only included for authenticated admin comparisons. The other five legacy businesses bypass Neon. The two verified businesses had no cash sales at comparison time.

Every query uses a read-only Neon HTTPS transaction. Comparisons use document IDs, references, cash amounts in pesewas, paid timestamps, legacy product IDs, names, prices, costs and quantities. If any record differs, the whole affected list comes from Firestore. Noncash invoices and display metadata remain in Firestore. Firestore is still required for these requests. This is a consistency test and adds query latency.

Ownership, personal accounts, KYC, wallet custody, customer checkout, crypto and MoMo settlement, record creation and daily closing still use the existing code. There is no background replication. Keep the comparison branch isolated. Before switching writes, test a complete merchant lifecycle on a disposable dataset with verified ownership, including retries, provider callbacks and ledger reconciliation.

[Neon driver and read-only transactions](https://neon.com/docs/serverless/serverless-driver) · [Neon pooling](https://neon.com/docs/connect/connection-pooling) · [Next.js route handlers](https://nextjs.org/docs/app/getting-started/route-handlers) · [Firestore snapshot reads](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/runQuery)
