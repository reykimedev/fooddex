import { typeInName } from '../itemMatch.ts';
import type { PlaceRow, ProductRow, Tables, TypeRow } from './rows.ts';

/**
 * Grouping products into items and labelling boxes on the phone (#263): the same answers as
 * services.suggest_type, GET /types/custom/export and POST /places/labels, from the phone's copy.
 */

/**
 * The item a product most likely belongs to (as services.suggest_type). First hit wins:
 * 1. Open Food Facts categories: the deepest one shared with a product the household already grouped,
 *    or with an item's own tags; at the same depth, what the household did wins over the catalog.
 * 2. An item name in the product name ("Thomy Mayonnaise" -> Mayonnaise).
 */
export function suggestType(t: Tables, offCategories: string[], name: string, excludeProduct?: string): TypeRow | null {
  const types = Object.values(t.types).filter((x) => !x.hidden);
  if (!types.length) return null;
  const depth = new Map(offCategories.map((c, i) => [c, i])); // Open Food Facts lists general to specific
  let best: [number, number, TypeRow] | null = null;
  const candidates: [number, TypeRow | undefined, string[]][] = [
    ...Object.values(t.products)
      .filter((p) => p.type_uid && p.uid !== excludeProduct)
      .sort((a, b) => (a.id ?? 1e12) - (b.id ?? 1e12))
      .map((p): [number, TypeRow | undefined, string[]] => [1, t.types[p.type_uid!]?.hidden ? undefined : t.types[p.type_uid!], p.off_categories ?? []]),
    ...types.sort((a, b) => (a.id ?? 1e12) - (b.id ?? 1e12)).map((x): [number, TypeRow, string[]] => [0, x, x.off_tags ?? []]),
  ];
  for (const [learned, x, tags] of candidates) {
    const shared = tags.filter((c) => depth.has(c)).map((c) => depth.get(c)!);
    if (!x || !shared.length) continue;
    const d = Math.max(...shared);
    if (!best || d > best[0] || (d === best[0] && learned > best[1])) best = [d, learned, x];
  }
  return best ? best[2] : typeInName(types, name);
}

/** For each product without an item, the item it most likely belongs to, A-Z by product name. */
export function typeSuggestions(t: Tables): { product: ProductRow; type: TypeRow }[] {
  return Object.values(t.products)
    .filter((p) => !p.type_uid)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((p) => ({ product: p, type: suggestType(t, p.off_categories ?? [], p.name) }))
    .filter((r): r is { product: ProductRow; type: TypeRow } => r.type !== null);
}

/** "Rivella rot" -> "rivella_rot", like the starter keys (as types._slug). */
export function slug(name: string): string {
  const n = name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
  return n.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
}

/** The household's own items in the starter catalog's format, most listed first (as GET /types/custom/export). */
export function customTypes(t: Tables) {
  const own = Object.values(t.types).filter((x) => !x.key) as (TypeRow & { times_listed?: number })[];
  return own
    .sort((a, b) => (b.times_listed ?? 0) - (a.times_listed ?? 0) || (a.name_de < b.name_de ? -1 : a.name_de > b.name_de ? 1 : 0))
    .map((x) => {
      const products = Object.values(t.products).filter((p) => p.type_uid === x.uid);
      const seen = [...new Set(products.filter((p) => p.off_categories?.length).map((p) => p.off_categories!.at(-1)!))].sort();
      return {
        key: slug(x.name_en) || slug(x.name_de),
        en: x.name_en,
        de: x.name_de,
        category: x.category,
        icon: x.icon,
        colour: x.colour,
        form: x.form,
        off_tags: [...(x.off_tags ?? [])],
        seen_off_categories: seen,
        product_count: products.length,
        times_listed: x.times_listed ?? 0,
        hidden: x.hidden,
      };
    });
}

/** As inventory.LABEL_ALPHABET: no 0/o, 1/l/i to mix up when typed. */
export const LABEL_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

/** A new label code no place of the household has (as inventory._new_label_code). */
const strongRandom = () => {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto;
  return c?.getRandomValues ? c.getRandomValues(new Uint32Array(1))[0] / 2 ** 32 : Math.random();
};

export function newLabelCode(t: Tables, random: () => number = strongRandom): string {
  const taken = new Set(Object.values(t.places).map((p: PlaceRow) => p.label_code).filter(Boolean));
  for (;;) {
    const code = Array.from({ length: 8 }, () => LABEL_ALPHABET[Math.floor(random() * LABEL_ALPHABET.length)]).join('');
    if (!taken.has(code)) return code;
  }
}
