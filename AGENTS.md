# Zyra development

Always prefix pnpm with `sfw` when installing or upgrading dependencies, including `sfw pnpm install --frozen-lockfile`, `sfw pnpm add` and `sfw pnpm update`. If Socket Firewall is unavailable, restore it before proceeding.

Use the relevant project skills in `.agents/skills/`. Always consult current official documentation for the systems you change, and cite it in the work summary. Treat skill examples as guidance. When sources disagree, verify against the primary specification, installed version and target network before proceeding. Clearly flag anything unverified.

- For CCTP, read `cross-chain/SKILL.md` and `cross-chain/cctp.md`. Check [Circle's Stellar guide](https://developers.circle.com/cctp/references/stellar), [message layout](https://developers.circle.com/cctp/technical-guide), [contract addresses](https://developers.circle.com/cctp/references/stellar-contracts), and [Stellar's CCTP docs](https://developers.stellar.org/docs/tokens/cross-chain-transfers).
- Use `assets` for USDC trustlines, `data` for RPC and payment reconciliation, `dapp` for wallets, `smart-contracts` for the registry and `standards` for anchor protocols. Consult [Stellar documentation](https://developers.stellar.org/docs), [Circle](https://developers.circle.com/), [Thirdweb](https://portal.thirdweb.com/) and the chosen payout provider's official coverage and API docs as applicable.
- Keep credentials out of Git and logs. Separate Testnet from Mainnet. Run the relevant tests and distinguish simulated results from signed transfers.

The six skills are project-local copies from [stellar/stellar-dev-skill at 5a40eb3](https://github.com/stellar/stellar-dev-skill/tree/5a40eb3a335400f576f764c0b8b2b93045e158e4/skills). Their Apache 2.0 license is in `.agents/skills/LICENSE`. Review upstream changes before updating.
