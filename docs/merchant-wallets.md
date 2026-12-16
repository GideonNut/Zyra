# Merchant wallets

## Stellar Testnet

After the usual merchant sign-in, opening the dashboard or completing business registration starts setup automatically. No additional signature is needed for new accounts. Each owner has a separate classic Stellar address for personal use and for each verified company. A configured company receiver takes priority. KYC still controls online checkout.

### Deployment

1. Set `NEXT_PUBLIC_STELLAR_NETWORK=testnet`. Use a separate sandbox Firestore database with the existing Firebase Admin credentials. Deny all direct client reads and writes to `stellarTestnetMerchantWallets`, sessions and ownership records. Check for overlapping permissions.
2. Set **server-only** `STELLAR_TESTNET_WALLET_KEY` to 32 cryptographically random bytes encoded as standard Base64. For a fresh database, generate once with `openssl rand -base64 32` in a trusted terminal. If wallets already exist, restore the original value. Keep an encrypted backup in a password manager. Never commit the key, print it in deployment logs, or store it in Firestore.
3. Use the same secret across deployments sharing a database. Redeploy after setting it in Vercel. Leave `STELLAR_TESTNET_KMS_KEY` and `STELLAR_TESTNET_PREVIOUS_WALLET_KEY` **unset** for ordinary setup. Missing or malformed configuration blocks new wallet creation.

### Security and recovery

The server generates an Ed25519 seed. [AES-256-GCM](https://nodejs.org/api/crypto.html) authenticates the format, key fingerprint, owner, business scope and public key. Each record stores a format identifier and a Base64 ciphertext containing a fresh 12-byte IV, 32-byte encrypted seed and 16-byte authentication tag. Firestore holds no plaintext seed or master key.

The server reserves the encrypted record using a create-only write. It verifies decryption and the public key before requesting Friendbot funding, signs only the Testnet Circle USDC trustline and checks authorization through Horizon before publishing the receiver. Retry after one minute if interrupted. Never delete a pending row to retry.

This setup is custodial. Anyone with the master key and wallet records can control those accounts. The application offers no withdrawal, arbitrary signing or managed key export endpoint. Use fresh, independently secured wallets for Mainnet. Testnet can reset.

Existing browser-encrypted accounts stay under the original signing wallet. **Back up secret key** and explicit repair require its original unlock signature. Protect the plaintext download and never share that signature. Automatic migration skips these wallets.

### Rotating keys and migrating to Cloud KMS

Back up Firestore and the current key before either change. Coordinate all writers so an old deployment cannot create wallets using a retired key.

- **AES rotation** – Move the original key to `STELLAR_TESTNET_PREVIOUS_WALLET_KEY` and set a new random `STELLAR_TESTNET_WALLET_KEY` in the same deployment. Only one previous key is supported at a time.
- **Cloud KMS** – Keep the AES keys available. Enable Cloud KMS in the sandbox project, create a dedicated symmetric Encrypt/Decrypt key and grant the Firebase Admin service account `roles/cloudkms.cryptoKeyEncrypterDecrypter` on that key only. Set `STELLAR_TESTNET_KMS_KEY` to its resource name without a version suffix, for example `projects/PROJECT_ID/locations/global/keyRings/zyra/cryptoKeys/stellar-testnet`. This immediately selects KMS for new wallets and starts migration on access. Check [pricing](https://cloud.google.com/kms/pricing), enable Data Access audit logs and keep request bodies out of logs. Use key version rotation within the same KMS key.

The next authenticated provisioning call for each managed wallet decrypts its seed, checks the public key, encrypts with the new provider and verifies the result by decrypting it again. A conditional write swaps only the protected data and activation state. The receiver stays the same. Failed migrations preserve the original ciphertext. Existing KMS wallets cannot automatically revert to AES.

Dormant accounts stay on the old key. Inspect every managed record's `format` before retiring a key. AES formats end with the first 32 hexadecimal characters of SHA-256 of the decoded key. The KMS format is `zyra-stellar-testnet-v1`. Retain the old keys and KMS versions securely for as long as any records or backups depend on them. Re-encryption cannot protect a seed that has already leaked.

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

1. Open the personal dashboard, sign in once and open the Stellar Testnet explorer link. Check the USDC issuer against Circle’s list.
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
