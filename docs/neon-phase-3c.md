# Phase 3C migration rehearsal

The isolated Neon schema-only branch `zyra-phase-3c` contains a limited copy of real business data. Restrict access and retire it after review. Never promote it or point production at it. The app continues using Firestore. No changes to production data, Vercel configuration or wallet custody were made.

| Firestore projection | Development branch | Result |
|---|---|---|
| Profiles and company bindings | 2 merchants, 3 businesses and test books | Two verified bindings and one provisional attribution |
| Cash receipts | 26 paid invoices, 30 lines, 26 sales | GH₵3,336.50 |
| Inventory | 24 products | Reconstructed openings and final counts matched. 9 unknown costs and 24 absent SKUs |
| Public company receivers | 2 Stellar testnet addresses | Both matched Horizon accounts with authorized Circle USDC trustlines and zero USDC at check time |
| Cash ledger | 26 journals, 52 postings | All balanced. No withdrawable balance |

## Limits

The operator attributed Paint Business to the merchant verified for Rices. The script pins both the legacy brand and merchant profile by document identity and creation time. It rechecks the Rices binding and requires the legacy binding to be absent. Paint uses the snapshot time to satisfy the required ownership timestamp in this simulation. The settings flag and import map mark the attribution as provisional. Database permission checks treat this merchant as owner on this branch. Require independent ownership evidence before enabling any real access. Never use these test timestamps as verification evidence.

Five businesses without ownership, two personal receivers, personal MoMo, crypto links, fee records, registry data, KYC and secrets stay outside this import. No test USDC assets or balances are posted. Wallet checks cover public addresses only. Recheck physical stock and unknown costs before relying on margins. No browser checkout, transfers or live sign-in were tested.

## Operations

Use Node 24, existing server environment variables and PostgreSQL 17 binaries on PATH or set PG_BIN. Keep secrets out of arguments and logs.

- Run `node --env-file=.env.local --import tsx scripts/migration/phase3c.mjs` for a projected read at one Firestore timestamp and a disposable local import. No raw exports are written. The optional --apply mode is a one-time operation pinned to the dedicated branch. It rejects a populated target. Do not rerun it against this populated branch.
- The driver checks the Neon organization, project, default branch, target ID, endpoint hostname and live PostgreSQL branch setting. Migration hashes and times must match. The import runs with READ COMMITTED for stock locks. SQL constraints and 22 local/remote fingerprints must match before commit. The original local-only importer retains its local pool guard.
- Run `node --env-file=.env.local --import tsx scripts/migration/verify-3c.mjs` to recheck the snapshot totals, permission boundaries and oversell protection. Daily closing is tested inside a deliberately rolled-back transaction. Use Node's --use-env-proxy and --use-system-ca flags when required by the environment.

[Neon branches](https://neon.com/docs/manage/branches) · [Neon HTTPS transactions](https://neon.com/docs/serverless/serverless-driver) · [Drizzle transactions](https://orm.drizzle.team/docs/transactions) · [Firestore snapshot reads](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/runQuery) · [Horizon accounts](https://developers.stellar.org/docs/data/apis/horizon/api-reference/resources/accounts) · [Circle USDC issuers](https://developers.circle.com/stablecoins/usdc-contract-addresses)
