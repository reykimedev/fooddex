import type { HistoryRow, ProductRow, RatingRow, Tables } from './rows.ts';

/**
 * Buy history on the phone (#256): the same answers as backend/fooddex/history.py and similar.py,
 * worked out from the phone's copy so they work offline.
 */

export const historyOfProduct = (t: Tables, productUid: string): HistoryRow | undefined =>
  Object.values(t.history).find((h) => h.product_uid === productUid);

export const ratingsOf = (t: Tables, h: HistoryRow | undefined): RatingRow[] =>
  h
    ? Object.values(t.ratings)
        .filter((r) => r.history_uid === h.uid)
        .sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))
    : [];

/** The average of the stars given, to one decimal; null when nobody gave any. */
export function averageStars(ratings: RatingRow[]): number | null {
  const stars = ratings.map((r) => r.stars).filter((s): s is number => !!s);
  return stars.length ? Math.round((stars.reduce((a, b) => a + b, 0) / stars.length) * 10) / 10 : null;
}

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

/** The history, last put in stock first, then the newest (as GET /api/history). `match` picks products. */
export function historyRows(t: Tables, match: (p: ProductRow) => boolean, neverBuyOnly = false, limit = 200): HistoryRow[] {
  return Object.values(t.history)
    .filter((h) => t.products[h.product_uid] && match(t.products[h.product_uid]) && (!neverBuyOnly || h.never_buy))
    .sort(
      (a, b) =>
        Number(!a.last_added_at) - Number(!b.last_added_at) ||
        (b.last_added_at ?? '').localeCompare(a.last_added_at ?? '') ||
        (b.first_seen_at ?? '').localeCompare(a.first_seen_at ?? ''),
    )
    .slice(0, limit);
}

// Buy again? (#111): liked products bought some weeks ago, none at home and none on a list.

const WEEK = 7 * 864e5;
const DEFAULT_GAP = 3 * WEEK;
const MIN_GAP = WEEK;
const MAX_GAP = 12 * WEEK;

/** How long the household usually goes between two of this product. */
export function usualGap(h: HistoryRow): number {
  const first = ms(h.first_seen_at);
  const last = ms(h.last_added_at);
  if ((h.times_added ?? 0) < 2 || Number.isNaN(first) || Number.isNaN(last)) return DEFAULT_GAP;
  return Math.min(Math.max((last - first) / (h.times_added - 1), MIN_GAP), MAX_GAP);
}

/** Rated 4 stars or more on average, or, unrated, put in stock three times or more. */
export function liked(t: Tables, h: HistoryRow): boolean {
  const avg = averageStars(ratingsOf(t, h));
  return avg != null ? avg >= 4 : (h.times_added ?? 0) >= 3;
}

export function buyAgain(t: Tables, now: Date, limit = 6): ProductRow[] {
  const held = new Map<string, number>();
  for (const s of Object.values(t.stock)) held.set(s.product_uid, (held.get(s.product_uid) ?? 0) + s.quantity);
  const heldProducts = new Set([...held].filter(([, n]) => n > 0).map(([uid]) => uid));
  const heldTypes = new Set([...heldProducts].map((uid) => t.products[uid]?.type_uid).filter(Boolean));
  const open = Object.values(t.entries).filter((e) => !e.done);
  const listedProducts = new Set(open.map((e) => e.product_uid).filter(Boolean));
  const listedTypes = new Set(open.filter((e) => !e.product_uid).map((e) => e.type_uid).filter(Boolean)); // "any milk" covers every milk
  const out: [number, ProductRow][] = [];
  for (const h of Object.values(t.history)) {
    const p = t.products[h.product_uid];
    if (!p || h.never_buy || !h.last_added_at) continue;
    if (heldProducts.has(p.uid) || listedProducts.has(p.uid)) continue;
    if (p.type_uid && (heldTypes.has(p.type_uid) || listedTypes.has(p.type_uid))) continue;
    if (!liked(t, h)) continue;
    const overdue = (now.getTime() - ms(h.last_added_at)) / usualGap(h);
    if (overdue >= 1) out.push([overdue, p]);
  }
  return out.sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, p]) => p);
}

// Similar products (similar.py): what two products share, scored.

export const SIMILAR_THRESHOLD = 2;
const NOISE = new Set(['and', 'with', 'the', 'mit', 'und', 'der', 'die', 'das', 'von', 'for', 'pack', 'bio', 'organic']);
const runs = (s: string, min = 1) => s.toLowerCase().match(new RegExp(`\\p{L}{${min},}`, 'gu')) ?? [];
const letters = (s: string, min = 1) => new Set(runs(s, min));

function words(p: ProductRow): Set<string> {
  const brand = letters(p.brand ?? '');
  return new Set([...letters(p.name, 3)].filter((w) => !brand.has(w) && !NOISE.has(w)));
}

function ingredients(p: ProductRow): Set<string> {
  const data = p.off_data && typeof p.off_data === 'object' ? p.off_data : {};
  const text = String(data.ingredients_text_de || data.ingredients_text || '').toLowerCase();
  return new Set(text.split(/[,;:()[\]]/).map((part) => runs(part).join(' ')).filter(Boolean));
}

const overlap = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  const both = [...a].filter((x) => b.has(x)).length;
  return both / new Set([...a, ...b]).size;
};

/** How alike two products are; SIMILAR_THRESHOLD or more counts as similar. */
export function similarScore(a: ProductRow, b: ProductRow): number {
  let points = 0;
  if (a.type_uid && a.type_uid === b.type_uid) points += 3;
  const wb = words(b);
  points += Math.min(2 * [...words(a)].filter((w) => wb.has(w)).length, 4);
  points += 3 * overlap(new Set(a.off_categories ?? []), new Set(b.off_categories ?? []));
  points += 2 * overlap(ingredients(a), ingredients(b));
  if (a.category === b.category && a.category !== 'Other') points += 0.5;
  return points;
}

/** The history products most like `product` (never itself), best match first. */
export function similarInHistory(t: Tables, product: ProductRow, limit = 5): HistoryRow[] {
  return Object.values(t.history)
    .filter((h) => h.product_uid !== product.uid && t.products[h.product_uid])
    .map((h) => [similarScore(product, t.products[h.product_uid]), h.id ?? 0, h] as const)
    .filter(([score]) => score >= SIMILAR_THRESHOLD)
    .sort((a, b) => b[0] - a[0] || b[1] - a[1])
    .slice(0, limit)
    .map(([, , h]) => h);
}
