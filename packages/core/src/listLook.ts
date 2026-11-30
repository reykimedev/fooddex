/**
 * How things look on the shopping list without a store: each tile in its own item's or product's
 * colour, and the catalog browsed by category while adding (collapsed rows, as in Bring).
 */
import { itemIcon } from './icons.ts';
import { categoryColour } from './tokens.ts';
import type { Colour } from './types.ts';

/** A category row as the server sends it (only what the look needs). */
export interface CategoryLook { key: string; name_de: string; name_en: string; colour: Colour | null; icon: string | null }

/** A product or item type: its own colour and icon when it has one, and its category. */
export interface ThingLook { id: number; category: string; colour: Colour | null; icon: string | null }

/** The colour a category shows: the household's own choice, else the built-in one. */
export function categoryLook(categories: readonly CategoryLook[], key: string): Colour {
  return categories.find((c) => c.key === key)?.colour ?? categoryColour(key);
}

/**
 * A list entry's colour and icon: the exact product's own, else its item's, else the category of the
 * first of them that has a real one ("Other" only when nothing better is known).
 */
export function entryLook(
  e: { name: string; category: string; product_id: number | null; type_id: number | null },
  from: { products?: readonly ThingLook[]; types?: readonly ThingLook[]; categories?: readonly CategoryLook[] },
): { colour: Colour; icon: string } {
  const product = e.product_id != null ? from.products?.find((p) => p.id === e.product_id) : undefined;
  const type = e.type_id != null ? from.types?.find((t) => t.id === e.type_id) : undefined;
  const category = [e.category, product?.category, type?.category].find((c) => c && c !== 'Other') ?? e.category;
  const colour = product?.colour ?? type?.colour ?? categoryLook(from.categories ?? [], category);
  return { colour, icon: itemIcon(product?.icon ?? type?.icon, e.name, category) };
}

/** One collapsed row while adding: a category and the catalog items in it. */
export interface CategoryGroup<T> { key: string; name: string; colour: Colour; icon: string | null; items: T[] }

/**
 * Catalog items by category, in the household's category order (as the rows come), each sorted by
 * name. With a query only the items whose German or English name has it, and only categories with any.
 */
export function browseByCategory<T extends { category: string; name_de: string; name_en: string }>(
  items: readonly T[], categories: readonly CategoryLook[], query: string, locale: string,
): CategoryGroup<T>[] {
  const q = query.trim().toLowerCase();
  const de = locale.startsWith('de');
  const nameOf = (x: { name_de: string; name_en: string }) => (de ? x.name_de : x.name_en) || x.name_de;
  const groups = new Map<string, CategoryGroup<T>>();
  for (const c of categories) {
    groups.set(c.key, { key: c.key, name: nameOf(c), colour: c.colour ?? categoryColour(c.key), icon: c.icon, items: [] });
  }
  for (const x of items) {
    if (q && !x.name_de.toLowerCase().includes(q) && !x.name_en.toLowerCase().includes(q)) continue;
    let g = groups.get(x.category);
    if (!g) {
      // A category without a row (or a hidden one): it still shows, after the household's own.
      g = { key: x.category, name: x.category, colour: categoryColour(x.category), icon: null, items: [] };
      groups.set(x.category, g);
    }
    g.items.push(x);
  }
  const out = [...groups.values()].filter((g) => g.items.length > 0);
  for (const g of out) g.items.sort((a, b) => nameOf(a).localeCompare(nameOf(b), locale));
  return out;
}

