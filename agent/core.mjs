// OncePay agent core (Node). Reads the vault, turns a sentence into a plan,
// previews each line with the vault's own check(), then pays with retry-safe IDs.
import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, decodeErrorResult, BaseError } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { aevum } from '../docs/js/chain.mjs';
import { parseInstruction, CODES, STATUS, fromUnits } from '../docs/js/rules.mjs';
import { payoutId, memo32 } from '../docs/js/ids.mjs';

export const VAULT_ABI = JSON.parse(readFileSync(new URL('../docs/abi/OncePayVault.json', import.meta.url)));

export function clients(pk, rpc = process.env.RPC_URL || aevum.rpcUrls.default.http[0]) {
  const chain = { ...aevum, rpcUrls: { default: { http: [rpc] } } };
  const transport = http(rpc, { retryCount: 4, retryDelay: 800, timeout: 30_000 });
  const pub = createPublicClient({ chain, transport });
  const account = pk ? privateKeyToAccount(pk) : undefined;
  const wallet = account ? createWalletClient({ chain, transport, account }) : undefined;
  return { pub, wallet, account, chain };
}

export async function readPayees(pub, vault) {
  const n = await pub.readContract({ address: vault, abi: VAULT_ABI, functionName: 'payeeCount' });
  const out = [];
  for (let i = 0n; i < n; i++) {
    const address = await pub.readContract({ address: vault, abi: VAULT_ABI, functionName: 'payeeList', args: [i] });
    const [allowed, cap, label] = await pub.readContract({ address: vault, abi: VAULT_ABI, functionName: 'payees', args: [address] });
    out.push({ address, allowed, cap, label });
  }
  return out;
}

/** Build a plan and preview every line with check() from the agent's address. */
export async function plan(pub, vault, agent, text, now) {
  const payees = await readPayees(pub, vault);
  const { period, lines } = parseInstruction(text, payees, now);
  for (const l of lines) {
    if (l.error) continue;
    l.id = payoutId(vault, period, l.payee, l.memo);
    l.code = Number(await pub.readContract({ address: vault, abi: VAULT_ABI, functionName: 'check', args: [agent, l.id, l.payee, l.amount] }));
    l.verdict = CODES[l.code];
  }
  return { period, lines };
}

async function statusOf(pub, vault, id) {
  const p = await pub.readContract({ address: vault, abi: VAULT_ABI, functionName: 'payouts', args: [id] });
  return STATUS[Number(p[0])];
}

/**
 * Pay one planned line. Exactly-once: if anything goes wrong after broadcast
 * (timeout, dropped RPC, crash and restart), we ask the chain what happened to this
 * payoutId before trying again. The contract itself also turns a replay into a no-op.
 */
export async function payLine({ pub, wallet }, vault, line, { attempts = 3, log = () => {} } = {}) {
  for (let i = 1; i <= attempts; i++) {
    const before = await statusOf(pub, vault, line.id);
    if (before === 'Paid' || before === 'Pending') return { status: before, hash: null, note: 'already recorded on-chain' };
    let hash;
    try {
      hash = await wallet.writeContract({ address: vault, abi: VAULT_ABI, functionName: 'pay', args: [line.id, line.payee, line.amount, memo32(line.memo)] });
      log(`  sent ${hash}`);
      const rc = await pub.waitForTransactionReceipt({ hash, timeout: 90_000, pollingInterval: 1500 });
      if (rc.status !== 'success') throw new Error('reverted');
      return { status: await statusOf(pub, vault, line.id), hash, block: rc.blockNumber };
    } catch (e) {
      const reason = explain(e);
      log(`  attempt ${i} failed: ${reason}`);
      if (/Refused/.test(reason)) return { status: 'Refused', hash, error: reason };
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
  return { status: await statusOf(pub, vault, line.id), hash: null, error: 'gave up after retries' };
}

export function explain(e) {
  if (e instanceof BaseError) {
    const data = e.walk?.((x) => x?.data)?.data;
    if (data) {
      try {
        const d = decodeErrorResult({ abi: VAULT_ABI, data });
        if (d.errorName === 'Refused') return `Refused: ${CODES[Number(d.args[0])].text}`;
        return d.errorName;
      } catch {}
    }
    return e.shortMessage || e.message;
  }
  return String(e?.message || e);
}

export { fromUnits, CODES };
