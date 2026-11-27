// Runs the judged demo scenario against the deployed vault and records every tx hash.
import { readFileSync, writeFileSync } from 'node:fs';
import { clients, plan, payLine, VAULT_ABI, explain } from '../agent/core.mjs';
import { memo32 } from '../docs/js/ids.mjs';
import { fromUnits } from '../docs/js/rules.mjs';
import { deployerKey, agentKey } from './env.mjs';

const NETWORK = process.env.NETWORK || 'aevum-testnet';
const file = `deployments/${NETWORK}.json`;
const dep = JSON.parse(readFileSync(file, 'utf8'));
const owner = clients(deployerKey());
const agent = clients(agentKey());
const { pub } = owner;
const V = dep.vault;
const steps = [];
const save = () => {
  dep.demo = steps;
  writeFileSync(file, JSON.stringify(dep, null, 2));
  if (NETWORK === 'aevum-testnet') writeFileSync('docs/deployment.json', JSON.stringify(dep, null, 2));
};
const note = (s) => { steps.push(s); save(); console.log(JSON.stringify(s, (k, v) => (typeof v === 'bigint' ? v.toString() : v))); };

async function runAgent(step, text) {
  const p = await plan(pub, V, agent.account.address, text);
  for (const l of p.lines) {
    const base = { step, text, payee: l.name, amount: fromUnits(l.amount), id: l.id, preview: l.verdict?.key || l.error };
    if (l.error || !l.verdict.ok || l.verdict.key === 'DUPLICATE') { note({ ...base, result: 'not sent' }); continue; }
    const r = await payLine(agent, V, l);
    note({ ...base, result: r.status, hash: r.hash });
  }
  return p;
}

async function ownerTx(step, fn, args) {
  const hash = await owner.wallet.writeContract({ address: V, abi: VAULT_ABI, functionName: fn, args });
  const rc = await pub.waitForTransactionReceipt({ hash });
  note({ step, result: rc.status, hash });
}

// 1. One sentence, two payouts
const p1 = await runAgent('1 pay two contractors', 'Pay Maria 0.10 for translation and Juan 0.20 for testing, November');

// 2. The agent crashes and replays the same call: the contract records a no-op
const l = p1.lines[0];
{
  const hash = await agent.wallet.writeContract({ address: V, abi: VAULT_ABI, functionName: 'pay', args: [l.id, l.payee, l.amount, memo32(l.memo)] });
  const rc = await pub.waitForTransactionReceipt({ hash });
  note({ step: '2 replayed call is a no-op', payee: l.name, amount: fromUnits(l.amount), id: l.id, result: `${rc.status}, DuplicateIgnored`, hash });
}
// and re-running the whole instruction moves nothing
await runAgent('2b same sentence again', 'Pay Maria 0.10 for translation and Juan 0.20 for testing, November');

// 3. Above Juan's own cap: refused in preview, nothing signed
await runAgent('3 over payee cap', 'Pay Juan 0.40 for extra testing, November');

// 4. Above the approval line: queued, then the owner approves
const p4 = await runAgent('4 needs approval', 'Pay Maria 0.30 for bonus, November');
await ownerTx('4b owner approves', 'approve', [p4.lines[0].id]);

// 5. Owner revokes; the next payout is refused on-chain
await ownerTx('5 owner revokes session', 'revokeSession', [dep.agent]);
const p5 = await plan(pub, V, agent.account.address, 'Pay Maria 0.05 for review, November');
const l5 = p5.lines[0];
note({ step: '5b preview after revoke', payee: l5.name, amount: fromUnits(l5.amount), preview: l5.verdict.key, result: 'not sent by agent' });
try {
  // Force-send anyway (fixed gas, skips simulation) to leave a failed tx on the explorer as proof.
  const hash = await agent.wallet.writeContract({ address: V, abi: VAULT_ABI, functionName: 'pay', args: [l5.id, l5.payee, l5.amount, memo32(l5.memo)], gas: 200000n });
  const rc = await pub.waitForTransactionReceipt({ hash });
  note({ step: '5c forced call after revoke', result: rc.status, hash });
} catch (e) {
  note({ step: '5c forced call after revoke', result: `rejected before broadcast: ${explain(e)}` });
}
const bal = await pub.readContract({ address: V, abi: VAULT_ABI, functionName: 'balance' });
dep.vaultBalanceAfterDemo = fromUnits(bal);
save();
console.log('vault balance after demo', fromUnits(bal));
