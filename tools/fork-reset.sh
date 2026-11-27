#!/usr/bin/env bash
# Local rehearsal: fresh anvil fork of Aevum testnet + deploy (no real tokens involved).
set -euo pipefail
export PATH=$HOME/.foundry/bin:$PATH
pkill -f "anvil --fork-url https://rpc-test.qday.info" || true; sleep 1
nohup anvil --fork-url https://rpc-test.qday.info --port 8545 --silent >/tmp/anvil.log 2>&1 &
for i in $(seq 1 30); do cast chain-id --rpc-url http://127.0.0.1:8545 >/dev/null 2>&1 && break; sleep 1; done
./tools/fork-fund.sh
RPC_URL=http://127.0.0.1:8545 NETWORK=aevum-fork node scripts/deploy.mjs
cp deployments/aevum-fork.json docs/deployment.fork.json
