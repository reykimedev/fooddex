import { accents, expiryColour, expiryKey } from '@fooddex/core';
import type { TFunction } from 'i18next';

export function expiryLabel(t: TFunction, daysLeft: number | null): string {
  const k = expiryKey(daysLeft);
  return k ? t(k.key, { count: k.count }) : '';
}

export function expiryHex(daysLeft: number | null): string {
  return accents[expiryColour(daysLeft)];
}
