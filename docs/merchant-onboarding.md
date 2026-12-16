# Merchant signup, KYC and daily sales

## Before enabling this release

This release requires a verified wallet owner and a fresh provider approval before a new Zyra payment. Deploy to a test environment first. No admin action is required to register a new business. Configure the provider before directing merchants to checkout. Without it, signup and reporting work and payment acceptance stays locked.

1. Use a separate [Didit sandbox application](https://docs.didit.me/) for development. Create an individual KYC workflow requiring an ID document, liveness and a face match. Decide which documents are accepted, what requires manual review, how long checks remain valid and how long to retain personal data. Configure appropriate consent and privacy notices. This checks the wallet operator’s identity. Company registry and beneficial ownership checks would require a separate KYB process.
2. Add server-only variables to the correct Vercel environment. Set `DIDIT_API_KEY` to the application key with session creation and decision read access, `DIDIT_WORKFLOW_ID` to the workflow UUID, and `DIDIT_ENVIRONMENT` to `sandbox` for simulated checks or `live` for real checks. Use separate keys and workflows. Never expose the key through a public variable. Live checks may incur charges.
3. Set the existing `NEXT_PUBLIC_APP_URL` and `NEXT_PUBLIC_BASE_URL` to the deployment's canonical origin. Allow its `/kyc` return URL in Didit. Run over HTTPS. Return URLs must use the same host as signup for the session cookie. If the provider opens another browser, return to the original one and refresh KYC status. No webhook or cron is needed for KYC.
4. Use Stellar Testnet and Paystack test keys for sandbox payments. Sandbox decisions cannot authorize Stellar mainnet, the existing Thirdweb mainnet networks or live Paystack. Keep test and production Firestore projects separate. Configure Firestore rules so only the server can access merchant profiles, sessions, reports and their subcollections, ownership, wallet backups, brands, payment links, payment attempts, invoices and settlement jobs. Check for overlapping permissive rules. Enable TTL on the `expiresAt` timestamp for `merchantSessions` to clean up old records. The server checks expiry independently.
5. Check existing company ownership records before rollout. Companies without a verified owner cannot open the merchant dashboard or initiate payments. Existing company slugs cannot be claimed through signup. Keep invitation links disabled. Resolve legacy ownership using independently verified records before enabling these merchants. Older personal Stellar payment links missing a wallet binding must be reissued after verification. Existing submitted transfers can continue settling. Previously distributed blockchain addresses and external processor sessions are outside the control of this app.

## Merchant walkthrough

1. Choose **Register a business** or open `/onboarding`. Enter the code sent to your email to sign in. Zyra completes the ownership challenge in the background for email accounts. External wallet users approve a sign-in message in their wallet. The server consumes a single-use challenge and sets an eight-hour HTTP-only session cookie.
2. Enter business name, category, contact email, phone and business URL. A logo is optional. The public brand and owner record are created atomically. Contact information stays in the private profile. Each wallet can self-register one business. An individual can also use the personal dashboard.
3. On `/kyc`, continue to Didit or open the dashboard while payments are locked. The server uses a pseudonymous wallet reference and saves the provider session ID. It checks the decision directly against the session, environment, workflow and wallet reference. It ignores browser status parameters. ID images and biometrics stay with Didit. A missing or unreadable decision locks payments.
4. After approval open `/c/<slug>`. Check that [automatic Stellar Testnet wallet setup](merchant-wallets.md) completed in Payment settings. Create a test invoice. Check that another wallet cannot use that company's dashboard. Customers do not need a merchant KYC session. The fixed-recipient CCTP demo remains separate from merchant payments.
5. Select **Daily sales** and choose a Ghana calendar date. Review sales and choose **Close sales**. Confirm once. Reopening that date returns the same report. Download a CSV at any time. No scheduler, withdrawal, transfer or wallet signature is involved in closing.

## Accounting

Daily reports are scoped to a wallet and optional company. The Ghana day rolls over at midnight UTC. Each date closes manually. A closed report preserves statuses at close. Payments recorded after that date has closed appear on the next open accounting date. Closing never changes the original invoices or stops existing settlements. Sales can continue after a close.

Only paid transactions enter gross totals. Crypto confirmations use the canonical payment link to avoid counting a mirrored invoice twice. Cash and manual sales use major currency units. Paystack confirmations use minor units and reported fees. Amounts use integer arithmetic. Unknown fees or net figures remain unavailable. Stellar totals use the amount received without deducting payer gas. The report tracks confirmed outcomes available to Zyra, so a cancelled external checkout with no provider update can remain pending. Legacy entries may lack fee or test environment metadata.

This first version reads the merchant's history when reconciling an open date and stores each closed report in one Firestore document. Monitor reads and the 1 MiB document limit before onboarding high-volume stores. Use per-day partitions and batched detail rows at higher volumes.

## References

- [Didit session creation](https://docs.didit.me/sessions-api/create-session) and [decision retrieval](https://docs.didit.me/sessions-api/retrieve-session)
- [Thirdweb signature verification](https://portal.thirdweb.com/references/typescript/v5/verifyEOASignature)
- [Firestore transactions](https://firebase.google.com/docs/firestore/manage-data/transactions)
- [Paystack transactions](https://paystack.com/docs/api/transaction/)
- [Circle CCTP on Stellar](https://developers.circle.com/cctp/references/stellar) and [Stellar cross-chain transfers](https://developers.stellar.org/docs/tokens/cross-chain-transfers)
