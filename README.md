# Zyra

See the live app at https://myzyra.vercel.app/ 

Create professional invoices that accept both crypto and mobile money payments with instant tracking and management

## What it does

Zyra is a comprehensive invoice management platform that supports multiple payment methods:

//////////////////////////- **Crypto Payments**: Accept XLM and USDC payments directly on Stellar
- **Mobile Money and Cards**: Accept Paystack mobile money and card payments
- **Invoice Management**: Track all payments in a unified dashboard
- **QR Code Generation**: Generate shareable QR codes for instant payments
- **Real-time Tracking**: Monitor payment status and invoice history

## How it works

### For Crypto Payments:
1. Connect your wallet
2. Create an invoice with amount and Stellar asset selection (XLM or USDC)
3. Share the generated QR code or payment link
4. Client scans and pays through their wallet
5. Track payment status in your dashboard

### For Mobile Money Payments:
1. Create an invoice with customer details and amount
2. Select mobile money or card
3. Customer completes payment through Paystack
4. Payment is automatically verified and invoice created
5. Track all Paystack payments in your dashboard

## Features

- **Stellar Payments**: Accept XLM and USDC payments on Stellar
- **Paystack Integration**: Accept mobile money and card payments
- **WhatsApp Notifications**: Automatic payment notifications via WhatsApp Business API
- **Unified Dashboard**: View all invoices (crypto + mobile money) in one place
- **Real-time Statistics**: Track total invoices, paid amounts, and pending payments
- **Professional Invoices**: Generate clean, professional invoice pages
- **Payment Verification**: Automatic payment verification and invoice creation
- **Webhook Support**: Reliable payment tracking through webhooks

## Tech Stack

- **Frontend**: Next.js 16, React 19, TypeScript
- **UI Components**: shadcn/ui, Tailwind CSS
- **Crypto Payments**: Thirdweb cross-chain checkout, with business-selected receiving network and currency; existing Stellar invoices remain supported
- **Mobile Money**: Paystack API integration
- **Wallet Connection**: Thirdweb Connect Button
- **Database**: Firebase Firestore

## Getting Started

1. Clone the repository
2. Use Node.js 24 and pnpm 10 or 11 with [Socket Firewall](https://github.com/SocketDev/sfw-free). Run `sfw pnpm install --frozen-lockfile`. Always use `sfw pnpm add` and `sfw pnpm update` for dependency changes.
3. Set up Firebase Firestore (see [FIREBASE_SETUP.md](./FIREBASE_SETUP.md) for detailed instructions)
4. Set up environment variables:
   - `FIREBASE_PROJECT_ID`: Your Firebase project ID
   - `FIREBASE_PRIVATE_KEY`: Your Firebase service account private key
   - `FIREBASE_CLIENT_EMAIL`: Your Firebase service account email
   - `NEXT_PUBLIC_STELLAR_NETWORK`: `testnet` or `public`
  - `STELLAR_RECORDER_SECRET`: Funded Stellar secret key for on-chain records
   - `PAYSTACK_SECRET_KEY`: Your Paystack secret key
   - `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY`: Your Paystack public key
5. Run the development server: `pnpm dev`
6. Open [http://localhost:3000](http://localhost:3000) in your browser

## Environment Variables

```env
# Firebase Configuration
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nYour private key here\n-----END PRIVATE KEY-----\n"
FIREBASE_CLIENT_EMAIL=firebase-adminsdk-xxxxx@your-project-id.iam.gserviceaccount.com

# Stellar
NEXT_PUBLIC_STELLAR_NETWORK=testnet
STELLAR_RECORDER_SECRET=S...
# Configure each merchant’s receiving address in their brand settings.

# Thirdweb (dashboard login)
NEXT_PUBLIC_THIRDWEB_CLIENT_ID=your_thirdweb_client_id

# Paystack Configuration
PAYSTACK_SECRET_KEY=your_paystack_secret_key
NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY=your_paystack_public_key
NEXT_PUBLIC_BASE_URL=http://localhost:3000

# WhatsApp Configuration (Optional)
WHATSAPP_ACCESS_TOKEN=your_whatsapp_access_token
WHATSAPP_PHONE_NUMBER_ID=your_whatsapp_phone_number_id
WHATSAPP_ENABLED=false
WHATSAPP_VERIFY_WEBHOOK=false
WHATSAPP_WEBHOOK_SECRET=your_webhook_secret
```

See [FIREBASE_SETUP.md](./FIREBASE_SETUP.md) for detailed Firebase setup instructions.

## Testing Firebase Connection

After setting up Firebase, test the connection by visiting:
```
http://localhost:3000/api/test-firebase
```

This will verify that your Firebase configuration is correct. See [HOW_TO_TEST_FIREBASE.md](./HOW_TO_TEST_FIREBASE.md) for detailed testing instructions.

## Payment Methods Supported

- **Cryptocurrencies**: USDC and XLM on Stellar
- **Mobile Money**: Ghana (GHS), Nigeria (NGN), and other Paystack-supported currencies
- **On-chain registry**: Payment records submitted to Stellar via Horizon

Built with modern web technologies for secure, fast, and reliable payment processing.

## Payment workers on Vercel

Checkout resumes registered CCTP burns every seven seconds. The connected
dashboard checks its loaded invoices immediately and rotates through batches of
ten every seven seconds. It refreshes paid status when the server confirms a
mint. Proof requests also resume due registry writes. Stellar signing stays server-side.
Browser calls only wake existing records by invoice reference. Treat references
as public and restrict Firestore writes to the backend.

Vercel Hobby runs the protected recovery endpoint once a day in production
during the 03:00 UTC hour. Recovery processes up to ten jobs per queue per run.
With no open clients, multiple stages or a backlog can take several days.

Checkout checks native ETH against the estimated fee before approval and
again before the burn. The direct payment path requires ETH even when a wallet
offers to sponsor approval. An approval alone does not transfer USDC.

After USDC approval and before requesting the burn signature, checkout simulates
the burn and reserves the invoice in Firestore. Only the reserving tab receives
the attempt token. Keep the CCTP collections private. The browser submits the
broadcast hash immediately and saves a local copy for retries. A wallet rejection
can release an unsubmitted reservation. Ambiguous disconnects leave it pending.

If the hash is missing, workers scan Circle DepositForBurn events in 200-block
pages from the reservation block. A missing-hash attempt can expire only after
30 minutes of wall time and a scan through a block timestamp at or beyond that
cutoff, leaving 12 recent blocks for reorgs. Workers checkpoint the scan cursor.
A submitted hash awaiting a receipt stays pending. Ambiguous wrapped burns
with matching hook data require review. After expiry, verify the wallet history
and reject any old prompt before retrying.
The backend checks the sender, chain, exact invoice calldata and successful
receipt before fetching Circle's attestation. This supports direct calls to
TokenMessengerV2. Do not sign a stale wallet prompt. For delayed broadcasts
outside the scan window, check the original transaction before retrying payment.
The reservation prevents competing checkout prompts but cannot stop independent
on-chain transfers or prove ownership of the supplied payer address.

Use Hobby for personal, non-commercial testing only.

1. Set a random server-only `CRON_SECRET` in Vercel Production before deploying.
   Generate it with `openssl rand -hex 32` and store it securely. Vercel Cron
   sends it as a bearer token. Never commit it.
2. Configure Firebase Admin and restrict client writes to worker collections.
   For Base Sepolia to Stellar Testnet, set `NEXT_PUBLIC_STELLAR_NETWORK=testnet`,
   `CCTP_ENABLED=true`, `NEXT_PUBLIC_CCTP_ENABLED=true` and the funded
   `CCTP_TESTNET_RELAYER_SECRET`. Only the demo needs `CCTP_TESTNET_RECEIVER`.
   The Testnet invoice contract needs its original `ZYRA_TESTNET_REGISTRY_SECRET`
   and stable `ZYRA_TESTNET_REGISTRY_HMAC`. Keep keys server-only.
3. Redeploy and check the Vercel Cron and function logs for
   `GET /api/cron/payments` before enabling checkout. A 204 means the scheduler ran,
   including when queues are disabled or busy. Check pending records and retry
   logs for individual outcomes. A 401 indicates failed authorization. A 503
   indicates a worker failure. The next scheduled call retries pending work.

Each queue processes up to ten records per call and stops taking new work
after 35 seconds. A Firestore lease in `paymentWorkerLeases` prevents overlap
and expires after 90 seconds if the function is interrupted. Settlement may take
multiple runs. Local `pnpm dev` polls every 15 seconds outside Vercel.
