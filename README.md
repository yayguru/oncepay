# ① OncePay

**Exactly-once stablecoin payroll for AI agents, on QDay Aevum testnet.**

You give an agent one sentence: *"Pay Maria 0.10 for translation and Juan 0.20 for testing, November."*
The agent turns it into tUSD8 payouts and previews every line with the vault's own rules. Then it pays.

- **A retry can never pay twice.** Every payout has an idempotency key; a replayed call is a recorded no-op.
- **The agent can't go past your limits.** Allowlisted payees, a cap per payee, a cap per payout, a daily budget and an expiry, all enforced by the contract.
- **Big payouts wait for you.** Anything above your approval line is queued until the owner approves it.
- **One click stops it.** Revoke the agent's session or pause the vault in one transaction.
- **The agent has an identity.** Its session is bound to an ERC-8004 agent id; if that identity moves, the session stops working.

Built for **Aevum Builder Challenge #1** (DoraHacks, QDay). Testnet only, test tokens only. All code in this repo was written during the build window.

| | |
|---|---|
| Live demo (web app) | https://yayguru.github.io/oncepay/ |
| Network | QDay Aevum testnet, chain id `44005`, RPC `https://rpc-test.qday.info`, explorer https://explorer-test.qday.info |
| Stablecoin | tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483` (6 decimals, official) |
| Live addresses and tx hashes | `DEPLOYMENT.md`, generated from chain logs by `scripts/after-faucet.sh` once the testnet deploy runs (pending faucet funds) |
| Demo video | see the DoraHacks BUIDL page |

---

## The problem

Small teams already pay contractors in stablecoins, and they would happily let an AI agent do the monthly run. Three things stop them:

1. **Agents retry.** A timeout, a dropped RPC response or a crash-and-restart makes an agent send the same payment again. With plain `transfer`, a retry is a second payment.
2. **Agent keys leak.** A prompt-injected or compromised agent with a funded key can drain it.
3. **Owners need a brake.** Spending limits, human approval for big amounts and an instant off switch, enforced somewhere the agent can't edit.

OncePay puts all three in one small vault contract the owner funds, and keeps the agent outside it.

## How it works

```mermaid
flowchart LR
  owner([Owner wallet]) -- createVault --> factory[OncePayFactory]
  factory --> vault[(OncePayVault<br/>tUSD8)]
  owner -- setPayee / grantSession / approve / revokeSession / setPaused --> vault
  agentKey([Agent key]) -- register --> reg[AgentIdentityRegistry<br/>ERC-8004 subset]
  vault -. session bound to agentId .-> reg
  sentence["'Pay Maria 0.10 for translation…'"] --> agent[Agent: CLI or web]
  agent -- 1. parse, payoutId = keccak(vault, period, payee, memo) --> agent
  agent -- 2. check() preview --> vault
  agent -- 3. pay(payoutId, to, amount, memo) --> vault
  vault -- tUSD8 --> payee([Payee])
  vault -- events --> audit[Audit trail in the web app<br/>eth_getLogs, 1,000-block pages]
```

### Core workflow

1. **Owner opens a vault** with `OncePayFactory.createVault()` (anyone can, from the web app) and funds it with tUSD8.
2. **Owner adds payees** (`setPayee(address, allowed, cap, label)`). Labels live on-chain, so the agent resolves "Maria" from the vault, not from an off-chain address book.
3. **Agent registers an ERC-8004 identity** (`AgentIdentityRegistry.register(agentURI)`), pointing at its agent card ([docs/agent.json](docs/agent.json)).
4. **Owner grants a session** to the agent key: `grantSession(agent, agentId, perTxCap, dailyCap, approvalAbove, expiresAt)`. The call fails unless the key owns that agent id.
5. **Agent plans**: the sentence becomes lines; each line gets `payoutId = keccak256(vault, period, payee, memo)`, so the same instruction always maps to the same IDs.
6. **Agent previews** each line with `check(agent, payoutId, to, amount)`, a view that runs the exact rule set of `pay()`. A fuzz test proves the two always agree.
7. **Agent pays** with `pay(payoutId, to, amount, memo)`:
   - within limits → `PayoutPaid`, tUSD8 moves;
   - above the approval line → `PayoutQueued`; the owner calls `approve` or `reject`;
   - same ID, same payee and amount → `DuplicateIgnored`, nothing moves;
   - same ID reused for something else → reverts `Refused(ID_CONFLICT)`.
8. **Owner can stop it at any time**: `revokeSession(agent)` or `setPaused(true)`.

### Result codes (shared by `check()` and `pay()`)

| Code | Meaning |
|---|---|
| 0 `OK` | will be paid now |
| 1 `OK_NEEDS_APPROVAL` | above the approval line, will be queued |
| 2 `DUPLICATE` | already done with this payout ID: a retry, no-op |
| 3 `PAUSED` · 4 `NO_SESSION` · 5 `SESSION_EXPIRED` · 6 `IDENTITY_MISMATCH` | owner-side brakes |
| 7 `PAYEE_NOT_ALLOWED` · 8 `OVER_PAYEE_CAP` · 9 `OVER_TX_CAP` · 10 `OVER_DAILY_CAP` | limits |
| 11 `ID_CONFLICT` · 12 `INSUFFICIENT_BALANCE` · 13 `ZERO_AMOUNT` | input errors |

The web app shows each code in plain language next to the line it applies to.

### Exactly-once, end to end

There are two layers:

- **Contract.** The payout ID is stored with its payee and amount. A second `pay` with the same ID cannot move funds; it either no-ops (`DuplicateIgnored`) or reverts (`ID_CONFLICT`). The daily budget is charged once.
- **Agent.** `agent/core.mjs → payLine()` reads the payout's on-chain status before every attempt. After a timeout or a lost receipt, it asks the chain what happened instead of guessing, then retries with the **same** ID. Up to three attempts with backoff; refusals are not retried.

## Repository

```
src/
  OncePayVault.sol           vault: caps, allowlist, approvals, revoke, pause, idempotent pay()
  OncePayFactory.sol         one vault per owner, created from the web app
  AgentIdentityRegistry.sol  ERC-8004 identity subset (Aevum has no public registry yet)
test/OncePay.t.sol           19 Foundry tests incl. a fuzz test: check() == pay()
agent/
  core.mjs                   plan → check() preview → pay with retry-safe IDs (viem)
  cli.mjs                    the agent as a command
  rules.test.mjs             parser, units and idempotency-key tests (node:test)
docs/                        the static web app (GitHub Pages): index.html, js/, abi/, agent.json
scripts/
  deploy.mjs                 deploy + demo vault setup on chain 44005 (refuses any other chain)
  demo.mjs                   the judged scenario from the CLI, records every tx hash
  replay.mjs                 sends a raw replay of a used payout ID (proves the no-op)
  collect.mjs                writes DEPLOYMENT.md from on-chain logs
  after-faucet.sh            one command: test, deploy, verify, record demo, collect, push
tools/                       recording harness (signer proxy, video), local fork helpers
```

## Run it

Requirements: Foundry (`forge`, `anvil`, `cast`), Node 20+.

```bash
git clone --recursive https://github.com/yayguru/oncepay && cd oncepay
npm install
npm run build          # forge build + export ABIs to docs/abi
npm test               # 19 Foundry tests + 5 agent tests
```

### Try the web app

Open https://yayguru.github.io/oncepay/ (or `npm run web` → http://127.0.0.1:4480).
Reading works without a wallet. To write, connect MetaMask or Rabby: the app adds Aevum (EIP-3085) and tUSD8 (EIP-747) for you.
Get free tQDAY and tUSD8 at https://faucet.qday.info/en. Then use **Open your own vault** (5 steps).

### Run the agent

```bash
# preview only, signs nothing
node agent/cli.mjs --dry-run "Pay Maria 0.10 for translation and Juan 0.20 for testing, November"
# pay (agent key from .env.agent)
node agent/cli.mjs "Pay Maria 0.10 for translation and Juan 0.20 for testing, November"
```

Example output shape:

```
Plan (period 2026-11) for vault 0x…
- Maria      0.10 tUSD8  translation  ->  Will be paid now
- Juan       0.20 tUSD8  testing  ->  Will be paid now
Paying Maria 0.10 (id 0x…)
  => Paid  https://explorer-test.qday.info/tx/0x…
```

### Deploy your own copy to Aevum testnet

```bash
cast wallet new                  # put the key in .env.deployer as DEPLOYER_PK / DEPLOYER_ADDR (chmod 600)
# fund DEPLOYER_ADDR at https://faucet.qday.info/en  (needs >= 0.02 tQDAY and >= 0.80 tUSD8)
npm run deploy                   # writes docs/deployment.json
npm run demo                     # runs the scenario and records tx hashes
node scripts/collect.mjs         # writes DEPLOYMENT.md
```

### Rehearse on a local fork (no faucet needed)

```bash
./tools/fork-reset.sh            # anvil fork of Aevum + deploy against the real tUSD8 contract
RPC_URL=http://127.0.0.1:8545 NETWORK=aevum-fork node scripts/demo.mjs
```

### Environment variables

| Name | Where | Purpose |
|---|---|---|
| `DEPLOYER_PK`, `DEPLOYER_ADDR` | `.env.deployer` | owner / deployer key (testnet only) |
| `AGENT_PK`, `AGENT_ADDR` | `.env.agent` | agent session key; generated by `deploy.mjs` if missing |
| `RPC_URL` | env | defaults to `https://rpc-test.qday.info` |
| `VAULT` | env | vault for `agent/cli.mjs`; defaults to `docs/deployment.json` |
| `FUND` | env | tUSD8 put into the demo vault (default `0.80`) |
| `NETWORK` | env | `aevum-testnet` (default) or `aevum-fork` |

Key files are git-ignored. See [.env.example](.env.example).

## How QDay / Aevum is used

| Piece | How |
|---|---|
| **Aevum testnet (44005)** | All contracts deploy there. Every script checks `eth_chainId == 44005` before signing. |
| **tUSD8** | The vault's only asset. Amounts use its 6 decimals end to end (`docs/js/rules.mjs`). |
| **ERC-8004 identity** | No ERC-8004 registry is published on Aevum yet (QDay FAQ: docs to follow), so OncePay deploys a minimal Identity Registry (`register`, `tokenURI`, `ownerOf`, metadata, the ERC-8004 events). Sessions are bound to an `agentId`; `check()` re-verifies ownership on every payout. The agent card is [docs/agent.json](docs/agent.json). |
| **Session keys and spending limits** | Implemented at the contract level: per-payout cap, rolling UTC-day cap, approval threshold, expiry, revoke. This works with any EOA today. |
| **Explorer (Blockscout)** | Contracts are verified with `forge verify-contract --verifier blockscout`. Every tx in the app and in DEPLOYMENT.md links to `explorer-test.qday.info`. |
| **RPC limits** | The audit trail pages `eth_getLogs` in 1,000-block windows, the public RPC's limit. |
| **Wallet onboarding** | EIP-3085 add-network and EIP-747 add-tUSD8 buttons; plain-language errors for wrong chain, no gas, refusals. |

### Known constraints

- The ERC-8004 registry here is a subset (no approvals / safeTransfer, no signed `agentWallet` updates). When QDay publishes its registry, the vault only needs that address: it calls `ownerOf(agentId)`.
- The approval line, caps and budget are per agent session. Per-payee monthly budgets are on the roadmap.
- The sentence parser is deterministic (no LLM): `Name amount [for memo]`, joined by commas or "and". Unknown names are flagged, never guessed. An LLM front-end can sit in front of it, because the contract re-checks everything anyway.
- The daily budget resets at 00:00 UTC.

## Safety model

- **Least privilege.** The agent key can only call `pay()`. It can't add payees, raise caps, withdraw or approve.
- **Every limit is on-chain.** The agent's preview is a convenience; the vault re-checks on `pay()`.
- **Kill switches.** `revokeSession` (one agent) and `setPaused` (everything) are single owner transactions. Moving the agent's ERC-8004 identity also kills its session.
- **Audit.** Every decision emits an event: paid, queued, approved, rejected, retry ignored, session granted or revoked. The web app reads the trail straight from the chain.
- **CEI.** State is written before any token transfer; the transfer return value is checked.

## Roadmap

- Plug into QDay's ERC-4337 smart accounts and stablecoin paymaster once their testnet addresses are documented, so owners and agents pay gas in USD8.
- x402: let the same vault pay per-request API invoices, with the same caps and payout IDs.
- Hybrid ECDSA + ML-DSA-65 owner approvals when QDay's post-quantum precompiles are confirmed.
- Per-payee monthly budgets, CSV import for payroll runs, and an ERC-8004 reputation hook after each settled payout.

## Business model

Teams and agent platforms that pay contractors or vendors in stablecoins. Planned pricing: free on testnet; on mainnet a small fee per settled payout, charged by the factory, with a flat plan for agent platforms that run many vaults. Distribution: agent frameworks that need a safe "pay" tool, and payroll or invoicing apps that want an agent mode without holding keys.

## License

MIT
