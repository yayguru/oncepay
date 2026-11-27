# DoraHacks BUIDL: Aevum Builder Challenge #1 — copy-paste fields

Hackathon: https://dorahacks.io/hackathon/qday/detail · deadline **11 Dec 2026, 09:00 Madrid** (08:00 UTC)
Required: GitHub link + demo video. Top 5 get a 3–5 min live call on 15 Dec, 07:00 Madrid.

## BUIDL name
OncePay

## Logo
`docs/logo.png` (480×480)

## Tagline / one-liner (≤ 120 chars)
Exactly-once tUSD8 payroll for AI agents on Aevum: one sentence in, capped payouts out, retries never pay twice.

## Short intro
OncePay lets an AI agent pay contractors in tUSD8 on QDay Aevum testnet without ever double-paying. Every payout has an on-chain idempotency key, the agent's session is bound to its ERC-8004 identity and capped by the owner, big payouts wait for approval, and one click revokes the agent.

## Description (markdown)

**Problem.** Small teams want an AI agent to run payroll in stablecoins. But agents retry, crash and get prompt-injected. With a plain transfer, a retried payment is a double payment, and a leaked agent key is an open wallet.

**What OncePay does.** The owner funds a vault with tUSD8 and sets the rules on-chain. The agent gets one sentence, e.g. *"Pay Maria 0.10 for translation and Juan 0.20 for testing, November"*, and:

1. resolves names from payee labels stored in the vault (no off-chain address book);
2. gives each line a payout ID = keccak(vault, period, payee, memo), so the same instruction always maps to the same IDs;
3. previews each line with the vault's `check()`, a view that runs exactly the rules `pay()` enforces (a fuzz test proves they always agree);
4. pays with `pay(payoutId, …)`. A retry with the same ID is a recorded no-op (`DuplicateIgnored`); reusing an ID for anything else reverts.

**Controls the agent can't bypass:** payee allowlist with per-payee caps, per-payout cap, daily budget, session expiry, approval queue above a threshold, instant `revokeSession`, `setPaused`. The session is bound to an ERC-8004 agent id; if the identity moves, the session stops.

**Built on Aevum:** contracts on chain 44005, official tUSD8 (6 decimals), a minimal ERC-8004 Identity Registry (none is published on Aevum yet), Blockscout-verified sources, EIP-3085/747 wallet onboarding, and an audit trail read from `eth_getLogs` in 1,000-block pages (the public RPC limit).

**Pieces:** `OncePayVault`, `OncePayFactory` (anyone can open a vault from the web app), `AgentIdentityRegistry`, an agent CLI (viem) with chain-checked retries, and a static web app. 19 Foundry tests + 5 agent tests. MIT.

**Next:** ERC-4337 smart accounts + USD8 paymaster once Aevum publishes the addresses, x402 invoices through the same vault, hybrid ECDSA + ML-DSA-65 owner approvals, per-payee monthly budgets.

## How to test (for judges)
1. Open https://yayguru.github.io/oncepay/ — reading needs no wallet. The demo vault, the agent's session (ERC-8004 id, caps, expiry) and the full on-chain audit trail are on the page, each tx linked to explorer-test.qday.info.
2. Type a sentence in **Ask the agent** and press **Preview**: every line shows what the vault will do (pay now / needs approval / already done / refused, with the reason).
3. To write: connect MetaMask (the app adds Aevum and tUSD8), get tQDAY + tUSD8 at https://faucet.qday.info/en, then **Open your own vault** (5 steps): create vault → register agent identity → add payee → grant session → deposit.
4. Code: `git clone --recursive https://github.com/yayguru/oncepay && npm install && npm run build && npm test`.
5. Agent CLI: `node agent/cli.mjs --dry-run "Pay Maria 0.10 for translation, November"`.

## Links
- GitHub: https://github.com/yayguru/oncepay
- Web app: https://yayguru.github.io/oncepay/
- Live addresses + every tx hash: https://github.com/yayguru/oncepay/blob/main/DEPLOYMENT.md (exists only after `scripts/after-faucet.sh` runs; check it returns 200 before pasting)
- Demo video: <YouTube unlisted link>

## Tags
Stablecoin, Payments, AI, Solidity, Foundry, ERC-8004

## Contracts (Aevum testnet, chain 44005)
Filled in automatically in DEPLOYMENT.md by `scripts/after-faucet.sh`.
