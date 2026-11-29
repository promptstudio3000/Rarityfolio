# Pokelandia NEAR Escrow Smart Contract (Testnet)

Non-custodial escrow contract in Rust (`near-sdk 5`) for P2P trading card deals.

## 3-Step Deploy to NEAR Testnet (Free)

1. Install toolchain (`rustup` + `cargo-near`):
   ```bash
   rustup target add wasm32-unknown-unknown
   cargo install cargo-near
   ```
2. Build reproducible WASM:
   ```bash
   cd contracts/near-escrow
   cargo near build non-reproducible-wasm
   ```
3. Create a free Testnet sub-account & deploy:
   ```bash
   cargo near deploy build-non-reproducible-wasm escrow.pokelandia.testnet \
     with-init-call new json-args '{}' prepaid-gas '30.0 Tgas' attached-deposit '0 NEAR' \
     network-config testnet sign-with-keychain send
   ```
4. Register the deployed Testnet account in Pokelandia Admin (`POST /api/v2/admin/near-contract` or `NEAR_ESCROW_CONTRACT=escrow.pokelandia.testnet`).
