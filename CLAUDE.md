# Project Configuration

## Package Manager
This project uses `pnpm` for package management.

- Install dependencies: `sfw pnpm install --frozen-lockfile`
- Always use `sfw pnpm add` and `sfw pnpm update` for dependency changes.
- Run development server: `pnpm dev`
- Build project: `pnpm build`
- Run linting: `pnpm lint`

## Environment Variables
Required environment variables:
- `NEXT_PUBLIC_THIRDWEB_CLIENT_ID` - Thirdweb client ID for dashboard login
- `MASTER_ADMIN_PASSWORD` - Master admin password for admin panel access

Stellar:
- `NEXT_PUBLIC_STELLAR_NETWORK` - `testnet` (default) or `public`
- `STELLAR_RECORDER_SECRET` - Funded Stellar secret key used to write registry transactions

## Development Guidelines
- Crypto invoices settle on Stellar (XLM and Circle USDC). Use helpers in `src/lib/stellar.ts` rather than EVM chain IDs.