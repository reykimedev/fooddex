/** The catalog search-and-select picker (#95): items and products in one ranked list. */
import { itemIcon } from './icons.ts';
import { matchLevel, productLook, typeLook, type SearchLook } from './search.ts';
import { categoryColour } from './tokens.ts';
import { typeName, type Colour, type ItemType, type Product } from './types.ts';

export type PickerRow = {
  key: string;
  kind: 'type' | 'product';
  id: number;
  name: string;
  sub: string;
  icon: string;
  colour: Colour;
};

/** 0 for the exact name, 1 when it starts with the search, 2 when a word does, 3 otherwise. */
export function nameRank(name: string, q: string): number {
  const n = name.toLowerCase();
  const s = q.trim().toLowerCase();
  if (!s || n === s) return 0;
  if (n.startsWith(s)) return 1;
  if (n.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(s))) return 2;
  return 3;
}

/**
 * Items (the catalog's types) and products as one list: best match first (a name or its translation,
 * #254), items before products at the same level, so "milk" shows Milk, then its products, then
 * Whole milk 1 l. Within a level favourites and what is at home come first, then A to Z.
 */
export function pickerRows(types: ItemType[], products: Product[], q: string, locale: string, limit = 40): PickerRow[] {
  const rows: (PickerRow & { level: number; look: SearchLook })[] = [];
  for (const t of types) {
    const name = typeName(t, locale) || t.name_de;
    const look = typeLook(t, name);
    const level = matchLevel(look, q);
    if (level === null) continue;
    rows.push({ key: `t${t.id}`, kind: 'type', id: t.id, name, sub: t.category, icon: itemIcon(t.icon, name, t.category),
      colour: t.colour ?? categoryColour(t.category), level: level * 2, look });
  }
  for (const p of products) {
    const look = productLook(p);
    const level = matchLevel(look, q);
    if (level === null) continue;
    rows.push({ key: `p${p.id}`, kind: 'product', id: p.id, name: p.name, sub: [p.brand, p.category].filter(Boolean).join(' · '),
      icon: itemIcon(p.icon, p.name, p.category), colour: p.colour ?? categoryColour(p.category), level: level * 2 + 1, look });
  }
  const habit = (l: SearchLook) => (l.favourite ? 0 : l.have ? 1 : 2);
  return rows.sort((a, b) => a.level - b.level || habit(a.look) - habit(b.look) || a.name.localeCompare(b.name))
    .slice(0, limit).map(({ level: _level, look: _look, ...r }) => r);
}
