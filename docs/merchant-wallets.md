# Merchant wallets

## Stellar Testnet

Use `NEXT_PUBLIC_STELLAR_NETWORK=testnet` with Zyra’s existing server-side Firebase configuration. Personal dashboards need no extra variables. A connected Thirdweb EOA starts enrollment when its dashboard opens. With external wallets, approve two identical unlock messages and a separate link message. Only approve these prompts on your trusted Zyra deployment. Never send an unlock signature to another person or site.

A new Stellar key is generated in the browser. The first two signatures must match so the original signing wallet can recover the AES-GCM backup. Randomized signatures and contract wallets are unsupported. Firestore holds the encrypted seed, nonce, public receiver and a hash of the recovery token. Deny all direct client reads and writes to the `stellarTestnetMerchantWallets` collection. Keep the Firebase Admin credentials server-side. The API checks the EVM and Stellar signatures and uses a create-only write before requesting Friendbot funding. A retry reuses the same account. Setup confirms Circle's authorized USDC trustline through Horizon.

Use **Back up secret key** on a private device. Move the downloaded plaintext file to secure storage. The original wallet and its signing behavior are needed for online recovery. Treat both the file and the unlock signature as sensitive. Testnet can reset. Never send real funds to this wallet or reuse its key on Mainnet. Production needs separate activation funding and a reviewed key-management and recovery design.

## Company dashboards

New businesses can [register themselves](merchant-onboarding.md) with a signed wallet session. Owner invitations are paused. Admin can create companies normally and configure a Stellar receiver under Payments. Existing verified owners retain wallet access. The app ignores invitation links and the API rejects both issuance and claims.

### Future invitation workflow

The following steps apply only after enabling `ownerInvitationsEnabled` in `src/lib/company-claim.ts` and redeploying.

Use the existing Admin login (one deployment-wide `MASTER_ADMIN_PASSWORD`). No company-specific environment settings or redeployments are required. Admin sessions expire after four hours.

1. Creating a company opens its private owner link. For an existing company, choose **Invite owner** in Admin.
2. Verify the recipient independently and deliver the link privately. Anyone holding it can claim the company with their own wallet. Links expire in 24 hours and issuing a new one revokes the previous link.
3. The owner opens the link, connects the intended Thirdweb wallet, checks the company and address and selects **Sign and claim company**. The server verifies the wallet signature, consumes the invitation and stores the owner in one Firestore transaction. A signature proves control of the wallet. The admin establishes the business relationship through invitation delivery.
4. Subsequent setup checks the saved owner. Existing Stellar receivers stay in place. A verified owner without a receiver can provision a wallet on Stellar Testnet. No additional invitation is needed on return visits.

Keep `companyOwnership` and `stellarTestnetMerchantWallets` inaccessible to direct Firebase clients. The Admin SDK uses server credentials. Never post invitation URLs in tickets or logs. Verified ownership cannot be overwritten by sending another invitation. A deleted company's slug stays reserved if it has an ownership record. There is no automated transfer or recovery for a lost owner account. The merchant session also checks company ownership for dashboard access, reporting and issuing invoices. Receiving payments requires separate identity verification.

## Verification

1. Open the personal dashboard, complete the signatures and open the Stellar Testnet explorer link. Check the USDC issuer against Circle’s list.
2. Reload and confirm the same address returns without funding or signature prompts. Create a Stellar USDC invoice and check its destination.
3. Switch Thirdweb accounts and confirm the previous receiver disappears. A company route should require its verified owner wallet unless a receiver is already configured.
4. Select **Celo Mainnet** to create a Thirdweb invoice in native CELO or Circle USDC. Celo uses real assets. It does not use Stellar Testnet funding.

## References

- [Stellar account activation](https://developers.stellar.org/docs/build/guides/transactions/create-account) and [trustlines](https://developers.stellar.org/docs/tokens/how-to-issue-an-asset)
- [Horizon account data](https://developers.stellar.org/docs/data/apis/horizon/api-reference/retrieve-an-account)
- [Circle USDC issuers](https://developers.circle.com/stablecoins/usdc-contract-addresses)
- [Thirdweb signature verification](https://portal.thirdweb.com/typescript/v5/verifySignature)
- [Celo network information](https://docs.celo.org/network)
- [Firestore transactions](https://firebase.google.com/docs/firestore/manage-data/transactions)
- [Next.js cookies](https://nextjs.org/docs/app/api-reference/functions/cookies)
