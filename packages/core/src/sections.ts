/**
 * Store sections (stored as aisles) and the item's main tag: a section suggested from the tag, and the list
 * grouped by section order, main tag or category.
 */

/** What an item type needs to name its main tag: the catalog's tags first, else the household's first tag. */
export type Tagged = {
  catalog_tags?: { key?: string; en: string; de: string }[] | null;
  tags?: string[] | null;
};

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const words = (text: string) => fold(text).match(/\p{L}+/gu) ?? [];

/** The main tag's names in every language it has ("Pasta", "Teigwaren"), main first; none without tags. */
export function groupTagNames(type: Tagged | null | undefined): string[] {
  const c = type?.catalog_tags?.[0];
  if (c) return [...new Set([c.en, c.de].filter(Boolean))];
  const own = type?.tags?.find((x) => x.trim());
  return own ? [own.trim()] : [];
}

/** The main tag to show, in the app's language. */
export function groupTag(type: Tagged | null | undefined, locale = 'en'): string | null {
  const c = type?.catalog_tags?.[0];
  if (c) return (locale.startsWith('de') ? c.de : c.en) || c.en || c.de;
  return groupTagNames(type)[0] ?? null;
}

/** Whether a section's name speaks of the tag: "Pasta & Reis" for Pasta, "Teigwaren" for Teigwaren(-regal). */
export function sectionMatchesTag(section: string, tagNames: string[]): boolean {
  const have = words(section);
  return tagNames.some((tag) => {
    const want = words(tag).filter((w) => w.length >= 3);
    return want.length > 0 && want.every((w) => have.some((h) => h.startsWith(w) || (h.length >= 4 && w.startsWith(h))));
  });
}

export type SectionSuggestion<A> = {
  section: A;
  /** The tag it came from, as shown. */
  tag: string;
  /** "name": the section is named after the tag; "neighbours": items with the same main tag sit there. */
  why: 'name' | 'neighbours';
};

/**
 * Where an item probably is in a store that has not placed it: a section named after its main tag, else the
 * section most of the store's placed items with that tag sit in. The user confirms it before it counts.
 *
 * `placements` are the store's (branch and chain) item placements, `tagNamesOf` gives an item's main-tag names
 * by its lower-case name, `item` is the item itself (left out of its own neighbours).
 */
export function suggestSection<A extends { name: string; position: number }>(
  tagNames: string[],
  sections: A[],
  placements: { item: string; aisle_name: string }[],
  tagNamesOf: (item: string) => string[],
  item = '',
): SectionSuggestion<A> | null {
  if (!tagNames.length) return null;
  const tag = tagNames[0];
  const named = sections.filter((a) => sectionMatchesTag(a.name, tagNames)).sort((a, b) => a.position - b.position);
  if (named.length) return { section: named[0], tag, why: 'name' };
  const same = new Set(tagNames.map(fold));
  const self = fold(item.trim());
  const votes = new Map<string, number>();
  const seen = new Set<string>();
  for (const p of placements) {
    const key = fold(p.item.trim());
    if (key === self || seen.has(key)) continue; // the branch's placement comes first and wins
    seen.add(key);
    if (!tagNamesOf(p.item).some((n) => same.has(fold(n)))) continue;
    const name = p.aisle_name.toLowerCase();
    votes.set(name, (votes.get(name) ?? 0) + 1);
  }
  let best: A | null = null;
  let most = 0;
  for (const a of [...sections].sort((x, y) => x.position - y.position)) {
    const n = votes.get(a.name.toLowerCase()) ?? 0;
    if (n > most) { best = a; most = n; }
  }
  return best ? { section: best, tag, why: 'neighbours' } : null;
}

/** How the list is grouped: by the store's section order (flat tiles), by main tag, or by category. */
export type ListGrouping = 'sections' | 'tag' | 'category';
export const LIST_GROUPINGS: ListGrouping[] = ['sections', 'tag', 'category'];

/**
 * Groups items under a heading, keeping their order (the store's walking order) inside each group.
 * Groups follow `order` when given (the household's category order), then the alphabet; items without a
 * heading come last, under `rest`.
 */
export function groupItems<E>(
  items: E[],
  headingOf: (item: E) => string | null | undefined,
  rest: string,
  order?: Map<string, number>,
): { title: string; items: E[] }[] {
  const groups = new Map<string, { title: string; items: E[]; last: boolean }>();
  for (const item of items) {
    const h = headingOf(item)?.trim();
    const k = h ? fold(h) : '\u0000rest';
    if (!groups.has(k)) groups.set(k, { title: h || rest, items: [], last: !h });
    groups.get(k)!.items.push(item);
  }
  const rank = (title: string) => order?.get(title) ?? Number.MAX_SAFE_INTEGER;
  return [...groups.values()]
    .sort((a, b) => Number(a.last) - Number(b.last) || rank(a.title) - rank(b.title) || a.title.localeCompare(b.title))
    .map(({ title, items }) => ({ title, items }));
}
