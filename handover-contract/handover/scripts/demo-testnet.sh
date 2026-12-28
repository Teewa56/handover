#!/usr/bin/env bash
# Builds, deploys and runs both demo paths on Stellar testnet.
# Takes several minutes. Output is saved to demo-log.txt.
set -euo pipefail
cd "$(dirname "$0")/.."
exec > >(tee demo-log.txt) 2>&1

NET=testnet
UNIT=10000000   # 7 decimals
step() { printf '\n=== %s ===\n' "$*"; }

step "Accounts"
for who in issuer seller buyer; do
  name="handover-$who"
  stellar keys address "$name" >/dev/null 2>&1 || stellar keys generate "$name" --network $NET --fund
done
ISSUER=$(stellar keys address handover-issuer)
SELLER=$(stellar keys address handover-seller)
BUYER=$(stellar keys address handover-buyer)
ASSET="TestUSDC:$ISSUER"

step "TestUSDC"
for who in seller buyer; do
  stellar tx new change-trust --source-account "handover-$who" --line "$ASSET" --network $NET
done
stellar tx new payment --source-account handover-issuer --destination "$BUYER" \
  --asset "$ASSET" --amount $((40000 * UNIT)) --network $NET
# The asset contract may already exist from an earlier run.
stellar contract asset deploy --asset "$ASSET" --source-account handover-issuer --network $NET || true
TOKEN=$(stellar contract id asset --asset "$ASSET" --network $NET)

step "Build and deploy"
stellar contract build
APP=$(stellar contract deploy --wasm target/wasm32v1-none/release/handover.wasm \
  --source-account handover-issuer --network $NET)
echo "Handover contract: $APP"
echo "Token contract:    $TOKEN"

call() { # call <signer> <function> [args...]
  local who=$1; shift
  stellar contract invoke --id "$APP" --source-account "handover-$who" --network $NET -- "$@"
}

terms() { # terms <interval seconds> <grace seconds>
  cat <<JSON
{"seller":"$SELLER","buyer":"$BUYER","token":"$TOKEN",
 "total_units":"6000",
 "price":"$((12000 * UNIT))",
 "down_payment":"$((2000 * UNIT))",
 "installment":"$((1000 * UNIT))",
 "interval":$1,"grace":$2}
JSON
}

step "Deal A: create, accept, pay"
A=$(call seller create_deal --terms "$(terms 600 120)" | tr -d '"')
call buyer accept --id "$A"
call buyer pay --id "$A" --amount $((1000 * UNIT))
call seller get_deal --id "$A"

step "Deal B: missed payment, then default"
B=$(call seller create_deal --terms "$(terms 60 30)" | tr -d '"')
call buyer accept --id "$B"
echo "Waiting 120 seconds for the deal to become overdue..."
sleep 120
call seller declare_default --id "$B"
call seller get_deal --id "$B"

step "Done"
echo "https://stellar.expert/explorer/testnet/contract/$APP"
