# TransactionRegistry

All your payments are automatically recorded on the Stellar network for complete transparency and audit trail.

**Everything is automatic — no setup or user action needed.**

## What Happens Automatically

When a payment is processed (mobile money or crypto):

✅ Transaction recorded on Stellar  
✅ Unique verification reference created  
✅ Status tracked (Recorded → Settled)  
✅ Invoice created with on-chain confirmation  
✅ All data immutable and verifiable  

## View Your Transactions

Your transactions appear automatically in your invoice records with blockchain confirmation.

To view recorded transactions on Stellar:  
**Explorer:** https://stellar.expert/explorer/public (or `/testnet` when `NEXT_PUBLIC_STELLAR_NETWORK=testnet`)

## How It Works

### Mobile Money Payments
```
Customer Pays → Paystack → Automatically Recorded on Stellar
```

### Crypto Payments
```
Customer Pays XLM or USDC → Horizon confirms payment → Automatically Recorded on Stellar
```

## Transaction Details

Each recorded transaction includes:
- Merchant Stellar address
- Payer address
- Amount and asset
- Unique reference hash
- Timestamp
- Status (Recorded/Settled/Refunded)

## Query API

Get transaction details programmatically:

```
GET /api/transaction-registry?id=reg_...
GET /api/transaction-registry?merchant=G...
```

## Blockchain Details

- **Network:** Stellar (public or testnet)
- **Horizon:** `https://horizon.stellar.org` or `https://horizon-testnet.stellar.org`
- **Explorer:** https://stellar.expert

Set `STELLAR_RECORDER_SECRET` to a funded Stellar account so registry entries are submitted on-chain. Without it, records are stored in Firestore only.

## Why This Matters

Your transactions are:
- **Permanent** - Recorded on Stellar forever (when the recorder account is configured)
- **Verifiable** - Can be checked by anyone
- **Immutable** - Cannot be altered or deleted
- **Transparent** - Complete audit trail

Everything works automatically behind the scenes. Your payments are always recorded and verifiable.
