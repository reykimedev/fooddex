import { typeName, type Product } from './types.ts';

/** One category on the catalog's Products tab, its products sorted by name. */
export interface ProductGroup {
  category: string;
  products: Product[];
}

/**
 * The catalog's Products tab: every exact product grouped by category, in the household's category
 * order (`order`, from /categories). Categories missing from it come after, by name. `ranked` keeps
 * the order products come in (a search's best match first, #254): the category of the best match leads.
 */
export function productGroups(products: Product[], order: string[] = [], ranked = false): ProductGroup[] {
  const byCategory = new Map<string, Product[]>();
  for (const p of products) byCategory.set(p.category, [...(byCategory.get(p.category) ?? []), p]);
  if (ranked) return [...byCategory].map(([category, list]) => ({ category, products: list }));
  const rank = (c: string) => {
    const i = order.indexOf(c);
    return i < 0 ? order.length : i;
  };
  return [...byCategory]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([category, list]) => ({ category, products: [...list].sort((a, b) => a.name.localeCompare(b.name)) }));
}

/** The item a product belongs to (Milk), in the app's language, or null when it has none. */
export function productTypeName(p: Pick<Product, 'type_name_de' | 'type_name_en'>, locale: string): string | null {
  if (!p.type_name_de && !p.type_name_en) return null;
  return typeName({ name_de: p.type_name_de ?? p.type_name_en ?? '', name_en: p.type_name_en ?? p.type_name_de ?? '' }, locale);
}
