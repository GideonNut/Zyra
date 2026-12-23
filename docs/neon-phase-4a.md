# Phase 4A · Local merchant workflow

Current sign-in and test account instructions are in [Phase 4B](neon-phase-4b.md). The original single-shop walkthrough below uses the Accra owner account.

Run from the project root with Node 24 and PostgreSQL 17 tools on PATH, or set PG_BIN to the directory containing initdb and pg_ctl. Run as a regular user on a Unix machine.

```sh
npm run db:test-shop
npm run dev:shop
```

Open http://127.0.0.1:3542 in the same environment. The launcher starts a disposable PostgreSQL cluster with peer authentication over a private Unix socket, applies the Drizzle migrations and seeds the synthetic test businesses. Stop it with Ctrl+C to discard the database. No database URL or cloud credentials are needed. Never expose this server through a public tunnel.

## Walkthrough

1. Open Manage stock. Create a product and adjust its opening quantity.
2. Create a cash invoice. Check that stock and revenue are unchanged until you record a receipt.
3. Optionally choose **Enable payments**, start verification and simulate approval with the separate reviewer code described in [Phase 4C](neon-phase-4c.md). Record cash and verify the stock change and paid status. Repeat with manual MoMo.
4. Open Daily sales. Compare the paid rows to the total. Close the day and reopen the saved report. Download CSV if needed.
5. Record another receipt. The closed total stays fixed. The next open business day includes the late receipt.

## Boundaries

The dashboard and daily sales page use the local server only in development through this launcher. Its API accepts a fixed shop identity. It validates the commands using the same schema as the rehearsal route and executes merchant_write in one PostgreSQL statement per write. An independent read returns a consistent snapshot of committed data and can include changes made by another tab. Retry the same command before leaving the page to reuse its request ID after a lost response.

The sandbox adds simplified controls for inventory, single-product whole-unit invoices and custom amounts. It reads the full synthetic shop for display. Production needs bounded queries, real session and tenant checks, reconciliation and a separate cutover decision. No live authentication, KYC, Paystack, wallet, withdrawal or settlement operations run here.

## References

- [Next.js custom server](https://nextjs.org/docs/app/guides/custom-server)
- [PostgreSQL transaction isolation](https://www.postgresql.org/docs/17/transaction-iso.html)
- [Neon connection pooling](https://neon.com/docs/connect/connection-pooling)

## Local verification

Chrome showed 10 units of Coffee at GHS 12.50 with GHS 7.00 unit cost. A two-unit unpaid invoice left sales at zero, stock at 10 and Record cash disabled. After simulated approval, recording cash reduced stock to 8. The second invoice only affected sales when manual MoMo was confirmed. The dashboard showed GHS 37.50 revenue, GHS 16.50 profit and 7 units. The saved report still showed both receipts and GHS 37.50 after reload.

The automated shop tests also cover rejecting non-local pools, unauthorized extra input, pre-approval payment rejection, concurrent identical requests, failed oversells, balanced journals, CSV content and carry-forward of late receipts.
