#!/usr/bin/env node
// OncePay agent CLI.
//   node agent/cli.mjs "Pay Maria 0.10 for translation and Juan 0.20 for testing, November"
//   node agent/cli.mjs --dry-run "..."     preview only, signs nothing
// VAULT defaults to docs/deployment.json; key from .env.agent (never printed).
import { readFileSync, existsSync } from 'node:fs';
import { clients, plan, payLine, fromUnits } from './core.mjs';
import { agentKey } from '../scripts/env.mjs';
import { EXPLORER } from '../docs/js/chain.mjs';

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const text = args.filter((a) => !a.startsWith('--')).join(' ');
if (!text) {
  console.error('usage: agent/cli.mjs [--dry-run] "Pay Maria 0.10 for translation, November"');
  process.exit(2);
}
const dep = existsSync(process.env.DEPLOYMENT || 'docs/deployment.json') ? JSON.parse(readFileSync(process.env.DEPLOYMENT || 'docs/deployment.json', 'utf8')) : {};
const vault = process.env.VAULT || dep.vault;
if (!vault) throw new Error('Set VAULT or deploy first');

const c = clients(agentKey());
const p = await plan(c.pub, vault, c.account.address, text);
console.log(`Plan (period ${p.period}) for vault ${vault}`);
for (const l of p.lines) {
  console.log(`- ${l.name.padEnd(8)} ${fromUnits(l.amount).padStart(6)} tUSD8  ${l.memo || ''}  ->  ${l.error || l.verdict.text}`);
}
if (dry) process.exit(0);
for (const l of p.lines) {
  if (l.error || !l.verdict.ok) continue;
  console.log(`Paying ${l.name} ${fromUnits(l.amount)} (id ${l.id.slice(0, 10)}…)`);
  const r = await payLine(c, vault, l, { log: console.log });
  console.log(`  => ${r.status}${r.hash ? `  ${EXPLORER}/tx/${r.hash}` : ''}${r.note ? `  (${r.note})` : ''}${r.error ? `  ${r.error}` : ''}`);
}
