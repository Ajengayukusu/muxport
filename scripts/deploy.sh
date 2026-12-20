#!/usr/bin/env bash
# Deploy your own MuxPort vault to Stellar testnet and write
# .secrets/config.json for the demo server. Testnet only.
set -euo pipefail
export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$PATH"
cd "$(dirname "$0")/.."

command -v stellar >/dev/null || { echo "Install Stellar CLI v30 first: https://developers.stellar.org/docs/tools/cli/install-cli"; exit 1; }
command -v cargo >/dev/null || { echo "Install Rust first: https://rustup.rs"; exit 1; }

stellar keys generate muxport-admin --network testnet 2>/dev/null || true
stellar keys generate muxport-payer --network testnet 2>/dev/null || true
ADMIN=$(stellar keys address muxport-admin)
PAYER=$(stellar keys address muxport-payer)
curl -s "https://friendbot.stellar.org?addr=$ADMIN" >/dev/null || true
curl -s "https://friendbot.stellar.org?addr=$PAYER" >/dev/null || true
sleep 5

(cd contracts/vault && stellar contract build)
VAULT=$(stellar contract deploy \
  --wasm contracts/vault/target/wasm32v1-none/release/muxport_vault.wasm \
  --source muxport-admin --network testnet --alias muxport-vault | tail -1)
echo "Vault: $VAULT"
# Native XLM SAC on testnet.
SAC=CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC
stellar contract invoke --id "$VAULT" --source muxport-admin --network testnet \
  -- initialize --admin "$ADMIN" --asset "$SAC" >/dev/null

mkdir -p .secrets data
chmod 700 .secrets
ADMIN_SECRET=$(stellar keys secret muxport-admin)
PAYER_SECRET=$(stellar keys secret muxport-payer)
LEDGER=$(curl -s https://horizon-testnet.stellar.org/ | grep -o '"history_latest_ledger": [0-9]*' | grep -o '[0-9]*')
cat > .secrets/config.json <<JSON
{
  "vaultId": "$VAULT",
  "adminPublic": "$ADMIN",
  "adminSecret": "$ADMIN_SECRET",
  "payerPublic": "$PAYER",
  "payerSecret": "$PAYER_SECRET",
  "startLedger": $LEDGER
}
JSON
chmod 600 .secrets/config.json
rm -f data/state.json
echo "Wrote .secrets/config.json. Now run: npm install && npm start"
