# TransactionRegistry - Technical Overview

> **For developers only** - Users don't need to do anything. All recording happens automatically.

## What's Happening Behind the Scenes

Every payment (mobile money or crypto) is recorded on Stellar via Horizon. A funded recorder account submits a transaction with a hash memo and `manageData` entry. Firestore stores a queryable copy.

### Automatic Flows

#### Mobile Money (Paystack)
1. Customer initiates payment in payment form
2. Paystack processes payment
3. Frontend calls `/api/paystack/verify`
4. Backend verifies with Paystack
5. **Automatically:** Transaction recorded to Stellar registry
6. **Automatically:** Invoice created in Firebase
7. **Automatically:** WhatsApp notification sent

#### Crypto (Stellar)
1. Merchant creates an XLM or USDC invoice
2. Customer pays with a Stellar wallet (SEP-7 URI / QR), including the invoice memo
3. Invoice page polls `/api/stellar/verify-payment`
4. Horizon match → invoice marked paid
5. **Automatically:** Transaction recorded to Stellar registry
6. **Automatically:** Invoice created in Firebase

### Code Structure

**Services:**
- `src/lib/stellar.ts` - Network, assets, SEP-7 URIs
- `src/lib/stellar-horizon.ts` - Incoming payment matching
- `src/lib/transaction-registry.ts` - On-chain + Firestore registry
- `src/lib/transaction-recorder.ts` - Hashing and record helpers

**API Endpoints:**
- `src/app/api/paystack/verify/route.ts` - Records Paystack transactions
- `src/app/api/stellar/verify-payment/route.ts` - Confirms Stellar payments
- `src/app/api/transaction-registry/route.ts` - Query API

## Configuration

```env
NEXT_PUBLIC_STELLAR_NETWORK=testnet
STELLAR_RECORDER_SECRET=S...
NEXT_PUBLIC_STELLAR_RECEIVER=G...
```

Fund the recorder account with a small amount of XLM so it can pay fees.

## Troubleshooting

**Transactions not recording on-chain?**
- Check `STELLAR_RECORDER_SECRET` is set and the account is funded
- Check server logs for Horizon submit errors
- Firestore still stores the record if submit fails

**Crypto invoice never marks paid?**
- Customer must include the exact memo shown on the invoice
- Amount and asset (XLM vs USDC) must match
- Destination must be the company's Stellar `G...` address
