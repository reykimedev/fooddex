import { z } from 'zod';

/**
 * Loyalty cards (#55): store cards shown as a barcode at the till. The member's own, or shared with the
 * household. The number is personal data: kept on the server and the household's phones, never sent elsewhere.
 */
export const CARD_FORMATS = ['ean13', 'code128', 'qr'] as const;
export type CardFormat = (typeof CARD_FORMATS)[number];

export const LoyaltyCard = z.object({
  id: z.number(),
  name: z.string(),
  number: z.string(),
  format: z.enum(CARD_FORMATS),
  chain_id: z.number().nullable(),
  chain_name: z.string().nullable(),
  shared: z.boolean(),
  /** Added by this member: only they change or remove it. */
  mine: z.boolean(),
});
export type LoyaltyCard = z.infer<typeof LoyaltyCard>;
export type CardFields = { name: string; number: string; format: CardFormat; chain_id: number | null; shared: boolean };

/** 13 digits with a right check digit, as on most Swiss cards. */
export function isEan13(n: string): boolean {
  if (!/^\d{13}$/.test(n)) return false;
  const d = [...n].map(Number);
  const sum = d.slice(0, 12).reduce((s, x, i) => s + x * (i % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === d[12];
}

/** What a scanned or typed number most likely is: a QR when the camera said so, EAN-13, else Code 128. */
export function guessCardFormat(number: string, scannedAs?: string): CardFormat {
  if (scannedAs === 'qr') return 'qr';
  return isEan13(number.trim()) ? 'ean13' : 'code128';
}

// Code 128 bar and space widths for values 0 to 106 (103-105 start A/B/C, 106 stop).
const C128 = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 ' +
  '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 ' +
  '232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 ' +
  '313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 ' +
  '111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 ' +
  '114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'
).split(' ');
export const CODE128_PATTERNS: readonly string[] = C128;

/** Code 128 symbol values for `text`: set C (pairs of digits) for an even run of digits, else set B. */
export function code128Values(text: string): number[] | null {
  if (!text || ![...text].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) <= 126)) return null;
  const digits = /^\d+$/.test(text) && text.length % 2 === 0 && text.length >= 4;
  const data = digits
    ? Array.from({ length: text.length / 2 }, (_, i) => Number(text.slice(i * 2, i * 2 + 2)))
    : [...text].map((c) => c.charCodeAt(0) - 32);
  const start = digits ? 105 : 104;
  const check = data.reduce((sum, v, i) => sum + v * (i + 1), start) % 103;
  return [start, ...data, check, 106];
}

/** The modules left to right, '1' a bar and '0' a space, as `barcodeModules` gives for EAN. */
export function code128Modules(text: string): string | null {
  const values = code128Values(text);
  if (!values) return null;
  return values
    .map((v) => [...C128[v]].map((w, i) => (i % 2 ? '0' : '1').repeat(Number(w))).join(''))
    .join('');
}
