export const MAX_USERNAME_LENGTH = 48;
export const KEY_SUFFIX_LENGTH = 10;
export const KEY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
// Unicode uppercase expands a character into at most three characters.
const maxPrefixLength = MAX_USERNAME_LENGTH * 3;
const maxPeriodLength = String(8760 / 24).length + 'day'.length;
export const MAX_KEY_LENGTH = maxPrefixLength + 2 + maxPeriodLength + KEY_SUFFIX_LENGTH;

export function durationTag(hours) {
  if (hours === 744) return 'month';
  for (const [size, unit] of [[720, 'month'], [168, 'week'], [24, 'day']]) {
    if (hours % size === 0) {
      const count = hours / size;
      return (count === 1 ? '' : count) + unit;
    }
  }
  return hours + 'h';
}

// Preserve stored identities while accepting canonical and older uppercase keys.
export function keyLookupCandidates(value) {
  const raw = value.trim(), upper = raw.toUpperCase();
  const parts = upper.split('-');
  const period = parts.at(-2);
  if (parts.length >= 3 && /^(?:[0-9]*(?:DAY|WEEK|MONTH|MON)|[0-9]+H)$/.test(period) && /^[A-Z0-9]{10}$/.test(parts.at(-1))) {
    parts[parts.length - 2] = period.toLowerCase().replace(/mon$/, 'month');
  }
  return [...new Set([raw, upper, parts.join('-')])];
}
