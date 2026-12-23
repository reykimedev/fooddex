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

const LIQUID = /\b(milk|milks|juice|water|drink|drinks|soda|cola|lemonade|beer|wine|cider|oil|vinegar|syrup|kefir|buttermilk|cream|broth|stock)\b|milk\b/i;

/** The package units the app offers for a product size. */
export const PACKAGE_UNITS = ['g', 'kg', 'ml', 'l', 'pcs'] as const;
export type PackageUnit = (typeof PACKAGE_UNITS)[number];

/**
 * The package size written in a product name: "Rivella rot 6 x 1.5l" -> 6 pieces of 1.5 l,
 * "Spaghetti 500g" -> 500 g, "Cola 33 cl" -> 330 ml. Null when the name has no size.
 */
export function sizeFromName(name: string): { count: number; amount: number; unit: PackageUnit } | null {
  const m = /(?:^|\s)(?:(\d+)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|dl|l|stk|stück|pcs)(?=\s|$)/i.exec(name);
  if (!m) return null;
  const n = Number(m[2].replace(',', '.'));
  const u = m[3].toLowerCase();
  const [amount, unit]: [number, PackageUnit] =
    u === 'cl' ? [n * 10, 'ml'] : u === 'dl' ? [n * 100, 'ml'] : u === 'stk' || u === 'stück' ? [n, 'pcs'] : [n, u as PackageUnit];
  if (!(amount > 0)) return null;
  return { count: m[1] ? Number(m[1]) : 1, amount: Math.round(amount * 1000) / 1000, unit };
}

/**
 * The unit a new product of an item most likely comes in: the one its other products use most,
 * else litres for drinks and liquids (milk, oil, vinegar), else null (keep what the form has).
 */
export function unitForItem(item: { category: string; name_en: string }, products: { package_unit: string | null }[]): PackageUnit | null {
  const counts = new Map<PackageUnit, number>();
  for (const p of products) {
    const u = p.package_unit as PackageUnit | null;
    if (u && (PACKAGE_UNITS as readonly string[]).includes(u)) counts.set(u, (counts.get(u) ?? 0) + 1);
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (best) return best[0];
  return item.category === 'Drinks' || item.category === 'Alcohol' || LIQUID.test(item.name_en) ? 'l' : null;
}
