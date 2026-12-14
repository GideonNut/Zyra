# Zyra invoice registry · Stellar Testnet

This Soroban contract records commitments and the recorder's settlement attestations. It never takes custody of funds. Zyra must independently verify each payment and reconcile it to the invoice before calling settle. A compromised recorder can falsely attest to payments. Use a dedicated signer, protect it with appropriate account thresholds and plan key recovery. This Testnet build has not undergone an independent audit.

## Build

Use Rust 1.92.0 with the wasm32v1-none target. Run these commands in this directory.

```sh
rustup target add wasm32v1-none
cargo build --locked --release --target wasm32v1-none
sha256sum target/wasm32v1-none/release/zyra_invoice_registry.wasm
```

## Interface

- The constructor requires the initial recorder's authorization. Read its public address with `recorder()`.
- `issue(id, commitment)` requires the recorder. Both arguments are nonzero 32-byte values. The contract timestamps the record and emits an issued event. It rejects existing IDs.
- `settle(id, payment)` requires the recorder. Each invoice may be settled once. The contract stores the nonzero payment digest, prevents its reuse and emits a settled event.
- `get(id)` returns the record or None. Lookups are public. BytesN inputs use 64 hexadecimal digits in Stellar Lab.
- `rotate(next)` requires authorization from both current and proposed recorders. No deletion or upgrade entry point exists.

## Integration conventions

Use an opaque random 32-byte ID or a domain-separated SHA-256 digest of a high-entropy invoice identifier. Bind the commitment to a canonical invoice snapshot including ID, network, merchant, asset issuer, amount in integer units and a random private salt. Store the snapshot and salt securely off-chain. Public ledger timestamps and activity are visible.

For a CCTP payment derive the payment digest consistently from the network, source domain and verified unique message nonce. Never include the invoice ID in this digest, since it must be identical for all attempts to use the same payment. A different digest bypasses the duplicate check. Validate token, amount, recipient, invoice hook and final Stellar execution separately. On retries read the record and compare hashes before attempting another write.

The deployment receipt lists two synthetic Testnet fixtures. The first was marked paid using a synthetic reference. The second is open. No real invoice data or payment was used. Testnet resets can clear contract state. Persistent entries and the contract instance use TTL extension on writes. Monitor expiration and restore archived entries as needed.
