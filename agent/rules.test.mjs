import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInstruction, toUnits, fromUnits } from '../docs/js/rules.mjs';
import { payoutId } from '../docs/js/ids.mjs';

const payees = [
  { label: 'Maria', address: '0x00000000000000000000000000000000000000a1' },
  { label: 'Juan', address: '0x00000000000000000000000000000000000000b2' },
];
const now = new Date('2026-11-27T12:00:00Z');

test('units round-trip', () => {
  assert.equal(toUnits('0.10'), 100000n);
  assert.equal(toUnits('$1'), 1000000n);
  assert.equal(fromUnits(250000n), '0.25');
  assert.throws(() => toUnits('0.1234567'));
});

test('parses two payees with memos and a month', () => {
  const r = parseInstruction('Pay Maria 0.10 for translation and Juan $0.20 for testing, November', payees, now);
  assert.equal(r.period, '2026-11');
  assert.deepEqual(r.lines.map((l) => [l.name, l.amount, l.memo, l.payee]), [
    ['Maria', 100000n, 'translation', payees[0].address],
    ['Juan', 200000n, 'testing', payees[1].address],
  ]);
});

test('country hints and commas', () => {
  const r = parseInstruction('pay Maria (Brazil) $0.10, Juan (Argentina) 0.20', payees, now);
  assert.equal(r.lines.length, 2);
  assert.equal(r.period, '2026-11-27');
});

test('unknown payee is flagged, not guessed', () => {
  const r = parseInstruction('pay Mallory 5', payees, now);
  assert.match(r.lines[0].error, /No payee/);
  assert.equal(r.lines[0].payee, undefined);
});

test('same instruction gives the same payout IDs (idempotent)', () => {
  const v = '0x00000000000000000000000000000000000000ff';
  const a = parseInstruction('pay Maria 0.10 for translation, November', payees, now);
  const b = parseInstruction('pay Maria 0.10 for translation, November', payees, new Date('2026-11-29T00:00:00Z'));
  assert.equal(payoutId(v, a.period, a.lines[0].payee, a.lines[0].memo), payoutId(v, b.period, b.lines[0].payee, b.lines[0].memo));
  const c = parseInstruction('pay Maria 0.30 for bonus, November', payees, now);
  assert.notEqual(payoutId(v, a.period, a.lines[0].payee, a.lines[0].memo), payoutId(v, c.period, c.lines[0].payee, c.lines[0].memo));
});
