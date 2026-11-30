import { de as filtersDe, en as filtersEn } from './i18n/filters.ts';
import { de as itemsDe, en as itemsEn } from './i18n/items.ts';
import { shownLabels, type Product } from './types.ts';

/** The allergens offered as "Without" filters, as Open Food Facts allergen tags (the EU's 14, nuts first). */
export const allergenTags = [
  'en:nuts', 'en:peanuts', 'en:milk', 'en:gluten', 'en:eggs', 'en:soybeans', 'en:sesame-seeds', 'en:fish',
  'en:crustaceans', 'en:molluscs', 'en:celery', 'en:mustard', 'en:lupin', 'en:sulphur-dioxide-and-sulphites',
] as const;

/** The text key of an allergen tag: 'en:sesame-seeds' -> 'allergen.sesame_seeds'. */
export const allergenKey = (tag: string) => `allergen.${tag.replace(/^[a-z]{2}:/, '').replace(/-/g, '_')}`;

/** The label keys offered as filters (organic, vegan, ...), in the order of shownLabels. */
export const labelKeys = [...new Set(Object.values(shownLabels))];

/** Lower case without accents, so "nusse" finds "Nüsse" and "creme" finds "Crème". */
export const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Trims each tag and drops empty ones and doubles ("bbq" after "BBQ"), keeping the first spelling (as the server). */
export function tidyTags(tags: string[]): string[] {
  const out: string[] = [];
  for (const t of tags.map((x) => x.trim().replace(/\s+/g, ' '))) {
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}

/** Whether a list of tags holds this one, whatever the case. */
export const hasTag = (tags: readonly string[] | undefined, tag: string) => (tags ?? []).some((t) => t.toLowerCase() === tag.toLowerCase());

/** Every tag the household uses on its items, each once (first spelling), sorted by name. */
export function householdTags(types: { tags?: string[] }[]): string[] {
  return tidyTags(types.flatMap((x) => x.tags ?? [])).sort((a, b) => a.localeCompare(b));
}

/** What the catalog's Products tab filters by. */
export interface ProductFilter {
  /** Free text. Words must all match; "no nuts", "ohne Nüsse" or "-nuts" leaves something out. */
  q?: string;
  /** Label keys (shownLabels values, 'vegan'): a product must have every one. */
  labels?: string[];
  /** Allergen tags ('en:nuts'): a product must have none of them, not even as traces, and must say what is in it. */
  without?: string[];
  /** A household tag: only products whose item has it. */
  tag?: string | null;
}

const NOT = new Set(['no', 'not', 'without', 'ohne', 'kein', 'keine', 'keinen', 'nicht']);

/** Splits a search into the words that must match and the ones to leave out ("no nuts", "-nuts"). */
export function parseQuery(q: string): { words: string[]; not: string[] } {
  const words: string[] = [];
  const not: string[] = [];
  let negate = false;
  for (const raw of fold(q).split(/[\s,]+/).filter(Boolean)) {
    if (NOT.has(raw)) { negate = true; continue; }
    const word = raw.startsWith('-') ? raw.slice(1) : raw;
    if (word) (negate || raw.startsWith('-') ? not : words).push(word);
    negate = false;
  }
  return { words, not };
}

const tagText = (tag: string) => tag.replace(/^[a-z]{2}:/, '').replace(/-/g, ' ');
const allergenNames = (tag: string) => {
  const key = allergenKey(tag) as keyof typeof filtersEn;
  return [tagText(tag), filtersEn[key] ?? '', filtersDe[key] ?? ''];
};
const labelNames = (tag: string) => {
  const key = shownLabels[tag as keyof typeof shownLabels];
  return key ? [tagText(tag), itemsEn[`label.${key}`], itemsDe[`label.${key}`]] : [tagText(tag)];
};

/** Whether we know what is in a product: an ingredient list or allergen data from Open Food Facts. */
export const knowsContents = (p: Product) => !!p.details.ingredients || p.allergens.length > 0 || p.traces.length > 0;

/** The text a "leave out" word is checked against: ingredients, allergens and traces in both languages. */
const contents = (p: Product) => fold([p.details.ingredients ?? '', ...[...p.allergens, ...p.traces].flatMap(allergenNames)].join(' '));

/**
 * The catalog's product filter. `tagsOf` gives the household tags of an item by its id. Leaving something
 * out ("Without nuts", "no nuts") keeps only products whose contents are known and don't name it.
 */
export function filterProducts(products: Product[], f: ProductFilter, tagsOf: (typeId: number) => string[] = () => []): Product[] {
  const { words, not } = parseQuery(f.q ?? '');
  const labels = f.labels ?? [];
  const without = f.without ?? [];
  const careful = not.length > 0 || without.length > 0;
  return products.filter((p) => {
    const tags = p.type_id != null ? tagsOf(p.type_id) : [];
    if (f.tag && !hasTag(tags, f.tag)) return false;
    if (!labels.every((k) => p.labels.some((l) => shownLabels[l as keyof typeof shownLabels] === k))) return false;
    if (careful && !knowsContents(p)) return false;
    if (without.some((a) => p.allergens.includes(a) || p.traces.includes(a))) return false;
    if (not.length) {
      const inside = contents(p);
      if (not.some((w) => inside.includes(w))) return false;
    }
    if (!words.length) return true;
    const hay = fold([
      p.name, p.brand ?? '', p.type_name_en ?? '', p.type_name_de ?? '', p.category, p.details.ingredients ?? '',
      ...p.labels.flatMap(labelNames), ...p.allergens.flatMap(allergenNames), ...tags,
    ].join(' '));
    return words.every((w) => hay.includes(w));
  });
}

/** The items with a household tag (the catalog's tag filter); all of them without one. */
export const filterTypesByTag = <T extends { tags?: string[] }>(types: T[], tag: string | null | undefined) =>
  tag ? types.filter((x) => hasTag(x.tags, tag)) : types;
