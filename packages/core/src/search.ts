/**
 * One way to rank search results on every screen (#254): direct name matches first, in either language,
 * accents ignored, then the household's habits, then A to Z. Runs on the device, so it works offline.
 */
import { allTags, fold, otherNames, type CatalogTag } from './filters.ts';

/** What a row offers to a search. */
export interface SearchLook {
  /** Its name and translations (an item's German and English name; a product's name and its item's names). */
  names: (string | null | undefined)[];
  /** Other fields that count as a match, below any name: brand, tags. */
  other?: (string | null | undefined)[];
  /** Matched last: ingredients, labels, allergens, category. */
  deep?: (string | null | undefined)[];
  /** Starred by the household. */
  favourite?: boolean;
  /** At home, or already on the list. */
  have?: boolean;
  /** Shown name, the last tie-breaker. */
  name: string;
}

/**
 * How well a search matches, smaller is better; null when it doesn't match at all.
 * 0 a name is the search, 1 a name starts with it, 2 a word in a name does, 3 a name contains it
 * (or every word of it), 4 other fields contain every word, 5 the deep fields do.
 */
export function matchLevel(look: SearchLook, q: string): number | null {
  const s = fold(q).trim().replace(/\s+/g, ' ');
  if (!s) return 0;
  const words = s.split(' ');
  const names = look.names.filter((n): n is string => !!n).map((n) => fold(n).trim());
  const all = (text: string) => words.every((w) => text.includes(w));
  let best: number | null = null;
  for (const n of names) {
    const level = n === s ? 0 : n.startsWith(s) ? 1 : wordStarts(n, s) ? 2 : n.includes(s) || all(n) ? 3 : null;
    if (level !== null && (best === null || level < best)) best = level;
  }
  if (best !== null) return best;
  const named = names.join(' ');
  const other = fold((look.other ?? []).filter(Boolean).join(' '));
  if (all(`${named} ${other}`)) return 4;
  const deep = fold((look.deep ?? []).filter(Boolean).join(' '));
  return all(`${named} ${other} ${deep}`) ? 5 : null;
}

/** Whether a word inside `name` (after a space, hyphen, bracket...) starts with `s`. */
function wordStarts(name: string, s: string): boolean {
  for (let i = name.indexOf(s, 1); i > 0; i = name.indexOf(s, i + 1)) {
    if (!/[\p{L}\p{N}]/u.test(name[i - 1])) return true;
  }
  return false;
}

/** Favourites first, then what is at home or on the list, then the rest. */
const habit = (look: SearchLook) => (look.favourite ? 0 : look.have ? 1 : 2);

/** The rows that match, each with its level, best first (match level, habits, then name). */
export function rankWithLevel<T>(rows: readonly T[], q: string, lookOf: (row: T) => SearchLook): { row: T; level: number }[] {
  const out: { row: T; level: number; look: SearchLook }[] = [];
  for (const row of rows) {
    const look = lookOf(row);
    const level = matchLevel(look, q);
    if (level !== null) out.push({ row, level, look });
  }
  out.sort((a, b) => a.level - b.level || habit(a.look) - habit(b.look) || a.look.name.localeCompare(b.look.name));
  return out.map(({ row, level }) => ({ row, level }));
}

/** The rows that match a search, best first. An empty search keeps every row, in its order. */
export function rankSearch<T>(rows: readonly T[], q: string, lookOf: (row: T) => SearchLook, limit = Infinity): T[] {
  if (!q.trim()) return rows.slice(0, limit);
  return rankWithLevel(rows, q, lookOf).slice(0, limit).map((x) => x.row);
}

/** Sorts rows already filtered elsewhere by how well they match; rows it can't place go last, in their order. */
export function sortBySearch<T>(rows: readonly T[], q: string, lookOf: (row: T) => SearchLook): T[] {
  if (!q.trim()) return [...rows];
  const ranked = rankWithLevel(rows, q, lookOf).map((x) => x.row);
  const placed = new Set(ranked);
  return [...ranked, ...rows.filter((r) => !placed.has(r))];
}

/** The best level among rows (for ordering groups by their best match); Infinity when none matches. */
export function bestLevel<T>(rows: readonly T[], q: string, lookOf: (row: T) => SearchLook): number {
  let best = Infinity;
  for (const row of rows) {
    const level = matchLevel(lookOf(row), q);
    if (level !== null && level < best) best = level;
  }
  return best;
}

/** What a catalog item offers to a search: both names and its other ones, its tags. */
export const typeLook = (x: {
  name_de: string; name_en: string; tags?: string[]; catalog_tags?: CatalogTag[]; aliases?: string[]; own_aliases?: string[]; favourite?: boolean; in_stock?: number;
}, name: string): SearchLook => ({
  // Another name for it ("Tomato sauce" for Pasta sauce) counts as much as its own.
  names: [x.name_de, x.name_en, ...otherNames(x)], other: allTags(x), favourite: x.favourite, have: (x.in_stock ?? 0) > 0, name,
});

/** What a product offers to a search: its name and its item's names, then brand, then the rest. */
export const productLook = (p: {
  name: string; brand?: string | null; type_name_de?: string | null; type_name_en?: string | null; category?: string;
  favourite?: boolean; in_stock?: number; details?: { ingredients?: string | null };
}): SearchLook => ({
  names: [p.name, p.type_name_de, p.type_name_en], other: [p.brand], deep: [p.category, p.details?.ingredients],
  favourite: p.favourite, have: (p.in_stock ?? 0) > 0, name: p.name,
});
