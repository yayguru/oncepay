// Pure helpers shared by the web app (browser) and the agent (Node). No dependencies.

export const DECIMALS = 6; // tUSD8

export const CODES = {
  0: { key: 'OK', text: 'Will be paid now', ok: true },
  1: { key: 'OK_NEEDS_APPROVAL', text: 'Above the approval line: waits for the owner', ok: true },
  2: { key: 'DUPLICATE', text: 'Already done with this payout ID: a retry, nothing will move', ok: true },
  3: { key: 'PAUSED', text: 'Vault is paused by the owner' },
  4: { key: 'NO_SESSION', text: 'Agent has no active session (revoked or never granted)' },
  5: { key: 'SESSION_EXPIRED', text: 'Agent session has expired' },
  6: { key: 'IDENTITY_MISMATCH', text: 'Agent key no longer owns its ERC-8004 identity' },
  7: { key: 'PAYEE_NOT_ALLOWED', text: 'Payee is not on the allowlist' },
  8: { key: 'OVER_PAYEE_CAP', text: "Above this payee's cap" },
  9: { key: 'OVER_TX_CAP', text: 'Above the per-payout cap' },
  10: { key: 'OVER_DAILY_CAP', text: "Would exceed today's budget" },
  11: { key: 'ID_CONFLICT', text: 'This payout ID was already used for a different payee or amount' },
  12: { key: 'INSUFFICIENT_BALANCE', text: 'Vault balance is too low' },
  13: { key: 'ZERO_AMOUNT', text: 'Amount is zero' },
};

export const STATUS = ['None', 'Paid', 'Pending', 'Rejected'];

export function toUnits(str) {
  const s = String(str).replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`Not an amount: ${str}`);
  const [i, f = ''] = s.split('.');
  if (f.length > DECIMALS) throw new Error(`Too many decimals: ${str}`);
  return BigInt(i) * 10n ** BigInt(DECIMALS) + BigInt((f + '000000').slice(0, DECIMALS));
}

export function fromUnits(u) {
  const n = BigInt(u);
  const i = n / 10n ** BigInt(DECIMALS);
  const f = (n % 10n ** BigInt(DECIMALS)).toString().padStart(DECIMALS, '0').replace(/0+$/, '');
  return f.length < 2 ? `${i}.${(f + '00').slice(0, 2)}` : `${i}.${f}`;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/**
 * Parse one plain-English instruction into payout lines.
 *   "Pay Maria 0.10 for translation and Juan $0.20 for testing, November"
 * Names are matched against the payee labels stored on-chain in the vault.
 * Returns { period, lines: [{ name, payee, amount, memo, error? }] }.
 */
export function parseInstruction(text, payees, now = new Date()) {
  const lower = text.toLowerCase();
  let period = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
  const m = MONTHS.findIndex((mo) => new RegExp(`\\b${mo}\\b`).test(lower));
  if (m >= 0) {
    const yr = (lower.match(/\b(20\d\d)\b/) || [])[1] || now.getUTCFullYear();
    period = `${yr}-${String(m + 1).padStart(2, '0')}`;
  }
  const explicit = text.match(/\bref[:\s]+([\w-]+)/i);
  if (explicit) period = explicit[1];

  const body = text.replace(/^\s*(please\s+)?pay\s+/i, '');
  const parts = body.split(/\s*(?:,|;|\band\b|\bplus\b)\s*(?=[A-Za-z][\w.'-]*\s*(?:\([^)]*\)\s*)?\$?\d)/i);
  const lines = [];
  for (const part of parts) {
    const mm = part.match(/^\s*([A-Za-z][\w.'-]*)\s*(?:\([^)]*\)\s*)?\$?\s*(\d+(?:\.\d+)?)\s*(?:t?usd8?|usd|dollars?)?\s*(?:for\s+(.+?))?\s*[.,]?\s*$/i);
    if (!mm) continue;
    const [, name, amt, memoRaw] = mm;
    const memo = (memoRaw || '').replace(new RegExp(`\\b(${MONTHS.join('|')})\\b.*$`, 'i'), '').replace(/[,.\s]+$/, '').trim();
    const hit = payees.find((p) => p.label.toLowerCase() === name.toLowerCase());
    const line = { name, amount: toUnits(amt), memo: memo.slice(0, 31) };
    if (hit) line.payee = hit.address;
    else line.error = `No payee called "${name}" in this vault`;
    lines.push(line);
  }
  return { period, lines };
}
