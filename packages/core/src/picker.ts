/** The catalog search-and-select picker (#95): items and products in one ranked list. */
import { itemIcon } from './icons.ts';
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
 * Items (the catalog's types) and products as one list: best name match first, items before
 * products at the same rank, so "milk" shows Milk, then Whole milk 1 l and the other products.
 */
export function pickerRows(types: ItemType[], products: Product[], q: string, locale: string, limit = 40): PickerRow[] {
  const rows: (PickerRow & { rank: number })[] = [
    ...types.map((t) => {
      const name = typeName(t, locale) || t.name_de;
      return { key: `t${t.id}`, kind: 'type' as const, id: t.id, name, sub: t.category, icon: itemIcon(t.icon, name, t.category),
        colour: t.colour ?? categoryColour(t.category), rank: nameRank(name, q) * 2 };
    }),
    ...products.map((p) => ({ key: `p${p.id}`, kind: 'product' as const, id: p.id, name: p.name, sub: [p.brand, p.category].filter(Boolean).join(' · '),
      icon: itemIcon(p.icon, p.name, p.category), colour: p.colour ?? categoryColour(p.category), rank: nameRank(p.name, q) * 2 + 1 })),
  ];
  return rows.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name)).slice(0, limit).map(({ rank: _rank, ...r }) => r);
}
