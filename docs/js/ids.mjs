// Idempotency key: the same vault + period + payee always gives the same payoutId,
// so re-running an instruction (or a crashed agent retrying) can never pay twice.
import { keccak256, encodePacked, stringToHex } from 'viem';
export function payoutId(vault, period, payee, memo = '') {
  return keccak256(encodePacked(['address', 'string', 'address', 'string'], [vault, period, payee, memo]));
}
export function memo32(s) {
  return stringToHex(s.slice(0, 31), { size: 32 });
}
