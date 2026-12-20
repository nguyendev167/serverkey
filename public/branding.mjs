export const APP_BRAND = 'HNH MOD';

export function normalizeBrand(value) {
  return value.replace(/con[\s_-]*cak/gi, APP_BRAND);
}
