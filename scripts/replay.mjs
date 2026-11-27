// Sends one raw pay() again with a payout ID that was already used, from the agent key,
// to prove on-chain that a replay is a no-op (emits DuplicateIgnored, moves nothing).
// Usage: node scripts/replay.mjs "Pay Maria 0.10 for translation, November"
import { readFileSync } from 'node:fs';
import { clients, plan, VAULT_ABI } from '../agent/core.mjs';
import { memo32 } from '../docs/js/ids.mjs';
import { agentKey } from './env.mjs';
const dep = JSON.parse(readFileSync(process.env.DEPLOYMENT || 'docs/deployment.json', 'utf8'));
const c = clients(agentKey());
const p = await plan(c.pub, dep.vault, c.account.address, process.argv[2] || 'Pay Maria 0.10 for translation, November');
const l = p.lines[0];
if (l.verdict?.key !== 'DUPLICATE') throw new Error(`Expected an already-used payout ID, got ${l.verdict?.key || l.error}`);
const before = await c.pub.readContract({ address: dep.vault, abi: VAULT_ABI, functionName: 'balance' });
const hash = await c.wallet.writeContract({ address: dep.vault, abi: VAULT_ABI, functionName: 'pay', args: [l.id, l.payee, l.amount, memo32(l.memo)] });
const rc = await c.pub.waitForTransactionReceipt({ hash });
const after = await c.pub.readContract({ address: dep.vault, abi: VAULT_ABI, functionName: 'balance' });
console.log(JSON.stringify({ replay: hash, status: rc.status, balanceBefore: before.toString(), balanceAfter: after.toString() }));
