# Phase 4E · Optional payment activation

Follow [Phase 4D](neon-phase-4d.md) to start the isolated shop. Signup requires basic business details. Owners can invoice, manage inventory, record cash or externally completed MoMo sales and close the day before identity verification. Staff permissions, stock, method and business restrictions still apply. Manual receipts never initiate a transfer.

Choose **Enable payments** to enter an address and tax ID. These are self-reported and encrypted locally. Only the business owner can start Didit. The return page and **Check status** request the latest decision from Didit. Only a matching approval with approved ID evidence starts provisioning. There is no background webhook worker.

## Optional Crossmint staging test

Use a dedicated [staging project](https://staging.crossmint.com/console/projects/apiKeys). Add these server-only settings to the isolated environment before starting the shop.

- `CROSSMINT_STAGING_API_KEY` needs the `wallets.create` scope.
- `CROSSMINT_TEST_EMAIL` is optional. If set, enter a comma-separated list of permitted tester email addresses. An existing single address still restricts access to that address.

Crossmint only runs in Gmail or Resend mode with a staging key after verified login and approved Didit identity. The server requests one EVM and one Stellar smart wallet with email recovery, checks owner, signer, recovery state and address, and stores only public addresses in the staging table. Check status retries missing entries using the same per-business and chain idempotency key. Provider wallets can survive disposal of the database. An existing wallet for the same email may be returned.

Wallet provisioning is not payment collection. No withdrawals, signer changes, online payments or asset transfers are implemented here. Stellar contract addresses require a separate settlement integration. Do not pass them to the classic Stellar wallet path. Production requires verified email delivery, durable key management and independent tests of wallet control and recovery.

Run `npm run db:test-providers` for local simulated provider tests. Crossmint is mocked even during the opt-in Didit sandbox test.

[Crossmint Create Wallet](https://docs.crossmint.com/api-reference/wallets/create-wallet) · [Didit decisions](https://docs.didit.me/sessions-api/retrieve-session) · [Stellar Asset Contract](https://developers.stellar.org/docs/tokens/stellar-asset-contract) · [Neon Drizzle guide](https://neon.com/docs/guides/drizzle)
