#!/usr/bin/env bash
# One command after the faucet: deploy to Aevum testnet, run + record the demo on the
# live chain, write DEPLOYMENT.md, commit and push. Testnet only (refuses other chain ids).
#
# Needs on the deployer address (see .env.deployer, DEPLOYER_ADDR):
#   >= 0.02 tQDAY  and  >= 0.80 tUSD8   from https://faucet.qday.info/en
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH=$HOME/.foundry/bin:$PATH
R=https://rpc-test.qday.info
T=0x456569838f1d43009A91ebA4263147Afd7233483
D=$(grep '^DEPLOYER_ADDR=' .env.deployer | cut -d= -f2)
[ "$(cast chain-id --rpc-url $R)" = "44005" ] || { echo "RPC is not Aevum testnet"; exit 1; }
GAS=$(cast balance "$D" --rpc-url $R); USD=$(cast call $T "balanceOf(address)(uint256)" "$D" --rpc-url $R | awk '{print $1}')
echo "deployer $D  tQDAY(wei) $GAS  tUSD8(units) $USD"
if [ "$GAS" -lt 20000000000000000 ] || [ "$USD" -lt 800000 ]; then
  echo "Not funded yet. Claim tQDAY and tUSD8 for $D at https://faucet.qday.info/en"; exit 2
fi
AVAIL=$(df --output=avail -BG /workspace | tail -1 | tr -dc 0-9); [ "$AVAIL" -ge 5 ] || { echo "Less than 5 GB free, stopping"; exit 3; }

forge test -q && npm run -s build && node --test agent/*.test.mjs >/dev/null
node scripts/deploy.mjs
for c in registry:AgentIdentityRegistry factory:OncePayFactory; do
  addr=$(node -e "console.log(require('./docs/deployment.json').${c%%:*})")
  args=""; [ "${c##*:}" = OncePayFactory ] && args="--constructor-args $(cast abi-encode 'c(address,address)' $T $(node -e "console.log(require('./docs/deployment.json').registry)"))"
  forge verify-contract --chain-id 44005 --verifier blockscout --verifier-url https://explorer-test.qday.info/api "$addr" "src/${c##*:}.sol:${c##*:}" $args || echo "verify ${c##*:} failed (retry later)"
done

# record the demo on the live chain through the real web app
(cd docs && python3 -m http.server 4480 >/tmp/oncepay-web.log 2>&1 &) ; WEBPID=$!
RPC_URL=$R node tools/signer-proxy.mjs >/tmp/oncepay-proxy.log 2>&1 & PROXYPID=$!
sleep 2
python3 tools/video/tts.py video-work
NETWORK=aevum-testnet RPC_URL=$R python3 tools/video/record.py video-work
python3 tools/video/assemble.py video-work video-work/oncepay-demo-testnet.mp4
kill $PROXYPID 2>/dev/null || true; pkill -f "http.server 4480" || true

node scripts/collect.mjs
git add docs/deployment.json DEPLOYMENT.md && git commit -m "Aevum testnet deployment + recorded demo run" && git push
mkdir -p media && cp video-work/oncepay-demo-testnet.mp4 media/ && echo "video: media/oncepay-demo-testnet.mp4"
