export const MAX_USERNAME_LENGTH = 48;
export const KEY_SUFFIX_LENGTH = 10;
export const KEY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
// Unicode uppercase expands a character into at most three characters.
const maxPrefixLength = MAX_USERNAME_LENGTH * 3;
const maxPeriodLength = String(8760 / 24).length + 'day'.length;
export const MAX_KEY_LENGTH = maxPrefixLength + 2 + maxPeriodLength + KEY_SUFFIX_LENGTH;

export function durationTag(hours) {
  if (hours === 744) return 'mon';
  for (const [size, unit] of [[720, 'mon'], [168, 'week'], [24, 'day']]) {
    if (hours % size === 0) {
      const count = hours / size;
      return (count === 1 ? '' : count) + unit;
    }
  }
  return hours + 'h';
}
