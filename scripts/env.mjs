// Loads keys from .env.deployer / .env.agent (chmod 600, git-ignored). Never prints them.
import { readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

export function loadEnv(file) {
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
  );
}

export function deployerKey() {
  const e = { ...loadEnv('.env.deployer'), ...process.env };
  if (!e.DEPLOYER_PK) throw new Error('DEPLOYER_PK missing: put it in .env.deployer');
  return e.DEPLOYER_PK;
}

export function agentKey() {
  let e = { ...loadEnv('.env.agent'), ...process.env };
  if (!e.AGENT_PK) {
    const pk = generatePrivateKey();
    writeFileSync('.env.agent', `AGENT_PK=${pk}\nAGENT_ADDR=${privateKeyToAccount(pk).address}\n`, { mode: 0o600 });
    chmodSync('.env.agent', 0o600);
    e = loadEnv('.env.agent');
  }
  return e.AGENT_PK;
}
