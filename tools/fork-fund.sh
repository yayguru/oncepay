#!/usr/bin/env bash
# Local-only: fund the deployer on an anvil fork of Aevum (no real tokens involved).
set -euo pipefail
R=${RPC_URL:-http://127.0.0.1:8545}
F=0x4551B2a3dE4F43e6613E23edf798Ab4FB0211564   # official tUSD8 faucet contract (holds tUSD8)
T=0x456569838f1d43009A91ebA4263147Afd7233483
D=$(grep '^DEPLOYER_ADDR=' .env.deployer | cut -d= -f2)
cast rpc anvil_setBalance "$D" 0x8AC7230489E80000 --rpc-url "$R" >/dev/null
cast rpc anvil_setBalance "$F" 0x8AC7230489E80000 --rpc-url "$R" >/dev/null
cast rpc anvil_impersonateAccount "$F" --rpc-url "$R" >/dev/null
cast send "$T" "transfer(address,uint256)" "$D" 1000000 --from "$F" --unlocked --rpc-url "$R" >/dev/null
echo "fork funded: $D"
