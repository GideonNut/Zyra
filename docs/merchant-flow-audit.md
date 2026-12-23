# Merchant flow review

Compared the original checkout and dashboard at 01d6b05 with onboarding at eeac696, follow-up 2b23bf6, a09208d and the working tree. This is a source review and automated regression run. It does not establish which production accounts are affected.

## Confirmed changes and regressions

| Flow | What changed | Current outcome |
| --- | --- | --- |
| Company dashboard | The old company queries accepted a company slug without checking the signed-in wallet. Onboarding required an exact owner. | An alternate email wallet lost access. The owner can now link it from Payment settings with an email code and wallet approval. Matching a contact email alone never grants access. |
| Sign-in feedback | a09208d blamed the email even when the contact email matched. The first onboarding version also showed a blocking account check during reload. | The message now explains linking. The reload screen was replaced with a loading placeholder and cached presentation data. Server authorization still runs. |
| Invoice creation | eeac696 checked payment eligibility before creating online invoices. Sandbox restrictions could block creation even for verified merchants. | 2b23bf6 separated creation from collection. Customers still need an eligible merchant and payment route to pay. |
| Crypto settings | Automatic Stellar accounts live outside the brand's manual receiver field. Superadmin checked the manual field and could show crypto as unavailable. | The local Superadmin changes check automatic wallet status as well. |
| Older and admin-created companies | Having a brand or an address in the address book no longer grants access. Self-service signup creates an ownership record. Admin creation does not. Owner invitations remain disabled. | Companies without a verified owner cannot use the merchant dashboard, automatic setup or owner-protected actions. They need verified assignment. Do not grant access to the first visitor. |
| Older unpaid crypto links | Checkout now checks owner and KYC. Personal Stellar links without merchantOwner cannot resolve a merchant. Company links require a valid owner and EVM links require a matching receiver. | Some legacy links will pause. Review ownership before backfilling or reissuing any link. Already-paid status is handled separately. |

## Other compatibility limits

- Old email and wallet sign-ins used different wallet addresses. No evidence of a previous automatic merge. Linking supports one secondary sign-in per registered owner. An existing merchant profile or company owner cannot be merged through this path. Revocation invalidates linked sessions. Legacy browser-encrypted Stellar backups still require the original signer.
- The old dashboard listed links by seller or receiver. The personal dashboard now excludes company links. Open the company dashboard for those. The server derives Stellar receivers from merchant records. An arbitrary receiver supplied by an older client is no longer sufficient.
- The delete endpoint now requires a company and an authorized session. Delete controls are tied to sales mode. No broken personal delete button was reproduced.
- Existing EVM network options remain in the source, with Celo added. Sandbox approval permits Stellar testnet and test Paystack collection. Live EVM collection remains gated. A sandbox invoice can still be created.
- Admin writes require an admin session. Older unauthenticated integrations and stale clients that omit merchant ownership on invoice creation will fail. Keep these checks.
- The setup message mentioning Paystack configuration was already in the original payment form. The current form removes it. A missing Vercel encryption key is a separate deployment dependency for automatic Stellar testnet wallet setup.

## Verification

Ran the TypeScript compiler and the Node test suite. Tests use simulated storage and provider responses, with real local wallet signatures. They cover duplicate grants, rejected proofs, conflicting profiles, linked sales access, destination enforcement, revocation, KYC gating, payment methods, wallet isolation and settlement recovery. They do not test a live email code, MetaMask on iPhone, production provider callbacks or a real transfer.

For device acceptance, open the company with the original wallet, choose Payment settings → Email sign-in, verify the code and approve once. Disconnect, sign in with email on the same company URL, compare invoices, daily totals and payment addresses, then check that removing access from the original wallet blocks the secondary session.
