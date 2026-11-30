import type { ItemType } from './types.ts';

/** Names compare in lower case with single spaces ("Grüne  Bohnen" = "grüne bohnen"). */
const key = (name: string) => name.toLowerCase().split(/\s+/).filter(Boolean).join(' ');

/**
 * The item a product name names, like the server's `type_in_name`: the longest item name found as a
 * word, or as the end of a compound ("Vollmilch 1 l" -> Milch, "Thomy Mayonnaise" -> Mayonnaise).
 * Hidden items are left out. Null when no item fits.
 */
export function typeInName<T extends Pick<ItemType, 'name_de' | 'name_en'> & { hidden?: boolean }>(types: T[], name: string): T | null {
  const words = name.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(Boolean);
  const whole = key(name);
  let found: [number, T] | null = null;
  for (const t of types) {
    if (t.hidden) continue;
    for (const n of new Set([key(t.name_de), key(t.name_en)])) {
      if (n.length < 3) continue;
      const hit = (n.includes(' ') ? whole.includes(n) : words.includes(n)) || (n.length >= 4 && words.some((w) => w.endsWith(n)));
      if (hit && (!found || n.length > found[0])) found = [n.length, t];
    }
  }
  return found ? found[1] : null;
}

/**
 * A name for a new item made from a product: the product name without its brand and package size
 * ("M-Classic Vollmilch 1 l", brand "M-Classic" -> "Vollmilch").
 */
export function itemNameFromProduct(name: string, brand = ''): string {
  let n = ` ${name} `;
  const b = brand.trim();
  if (b) n = n.replace(new RegExp(`\\s${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s)`, 'gi'), ' ');
  n = n
    .replace(/\s\d+(?:[.,]\d+)?\s*(?:x\s*\d+(?:[.,]\d+)?\s*)?(?:kg|g|mg|ml|cl|dl|l|pcs|stk|stück|st)?(?=\s)/gi, ' ')
    .replace(/\s\d+\s*x(?=\s)/gi, ' ');
  return n.split(/\s+/).filter(Boolean).join(' ');
}
