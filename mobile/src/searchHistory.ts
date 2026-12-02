import { keepAnswer, type Keep } from './remember.ts';

/** One search typed into a search field. */
export type SearchEntry = { q: string; at: number };

/** Which search field a history belongs to: each field keeps its own. */
export type SearchArea = 'search' | 'catalog';

export type SearchHistories = Partial<Record<SearchArea, SearchEntry[]>>;

/** How many searches each field keeps. */
export const SEARCH_HISTORY_MAX = 8;
/** A search shorter than this is not kept. */
export const SEARCH_MIN_LENGTH = 2;
/** A search typed on within this long replaces the one it grew from ("mil", then "milk"). */
const GREW_WITHIN = 60_000;
/** Kept with the other remembered answers, so signing out forgets it (see `rememberedKeys`). */
const KEY = 'searches';

/**
 * The search made again moves to the top, one entry per text (any case), newest first. A search that
 * just grew from the one before ("mil" to "milk") takes its place instead of adding a second entry.
 */
export function addSearch(list: SearchEntry[], text: string, at: number): SearchEntry[] {
  const q = text.trim().replace(/\s+/g, ' ');
  if (q.length < SEARCH_MIN_LENGTH) return list;
  const lower = q.toLowerCase();
  const rest = list.filter((e) => {
    const old = e.q.toLowerCase();
    return old !== lower && !(at - e.at < GREW_WITHIN && lower.startsWith(old));
  });
  return [{ q, at }, ...rest].slice(0, SEARCH_HISTORY_MAX);
}

export function removeSearch(list: SearchEntry[], q: string): SearchEntry[] {
  return list.filter((e) => e.q !== q);
}

export async function loadSearches(keep: Keep): Promise<SearchHistories> {
  const raw = await keep.get(`remembered.${KEY}`).catch(() => null);
  if (!raw) return {};
  try {
    const all = JSON.parse(raw) as unknown;
    if (!all || typeof all !== 'object' || Array.isArray(all)) return {};
    const out: SearchHistories = {};
    for (const [area, list] of Object.entries(all)) {
      if (!Array.isArray(list)) continue;
      out[area as SearchArea] = list.filter((e): e is SearchEntry => typeof e?.q === 'string' && typeof e?.at === 'number');
    }
    return out;
  } catch {
    return {};
  }
}

export function saveSearches(keep: Keep, all: SearchHistories): Promise<void> {
  return keepAnswer(keep, KEY, all);
}

/** Change one field's history, reading the others fresh so two screens never undo each other's searches. */
export async function changeSearches(keep: Keep, area: SearchArea, change: (list: SearchEntry[]) => SearchEntry[]): Promise<SearchEntry[]> {
  const all = await loadSearches(keep);
  const next = change(all[area] ?? []);
  await saveSearches(keep, { ...all, [area]: next });
  return next;
}
