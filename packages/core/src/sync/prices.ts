import type { OpenPrice } from '../types.ts';
import { liked } from './history.ts';
import type { EntryRow, PriceRow, ProductRow, StoreRow, Tables } from './rows.ts';
import { sortEntries } from './sorting.ts';

/**
 * Prices on the phone (#259): the same answers as backend/fooddex/api/prices.py and store_match.py,
 * worked out from the phone's copy. Open Prices answers come from the server (it asks Open Prices, at most
 * once a week per barcode) and are kept on the phone as they came, read-only (decision 0021).
 */

/** Own prices older than this still show in the history but no longer count for the usual price. */
export const USUAL_DAYS = 180;
export const ATTRIBUTION = 'Open Prices, Open Food Facts (ODbL)';
const DAY = 864e5;

/** Python's round(): halves go to the even number, so the phone and the server agree. */
export function pyRound(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export type Estimate = {
  store_uid: string | null;
  chain_uid: string | null;
  label: string | null;
  amount_cents: number;
  currency: string;
  count: number;
  last_on: string;
  source: 'own' | 'open_prices';
};
export type Estimates = {
  estimate: { amount_cents: number; source: 'own' | 'open_prices' } | null;
  estimates: Estimate[];
  prices: PriceRow[];
  open_prices: OpenPrice[];
  attribution: string | null;
};

const label = (t: Tables, store: StoreRow | undefined, chainUid: string | null) => {
  const chain = chainUid ? t.chains[chainUid] : undefined;
  if (store) return chain ? `${chain.name} ${store.name}` : store.name;
  return chain?.name ?? null;
};

/** Usual price per store or chain: the median of the household's recent prices there, else the newest Open
 * Prices price at a shop of that name (as prices.estimates). */
export function estimates(t: Tables, product: ProductRow, open: OpenPrice[], today: Date): Estimates {
  const since = isoDay(new Date(today.getTime() - USUAL_DAYS * DAY));
  const own = Object.values(t.prices)
    .filter((p) => p.product_uid === product.uid)
    .sort((a, b) => b.seen_on.localeCompare(a.seen_on) || (b.id ?? 1e12) - (a.id ?? 1e12));
  const groups = new Map<string, PriceRow[]>();
  for (const p of own) {
    if (p.seen_on < since) continue;
    const key = p.store_uid ? `store:${p.store_uid}` : `chain:${p.chain_uid ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const out: Estimate[] = [];
  const covered = new Set<string>();
  for (const ps of groups.values()) {
    const store = ps[0].store_uid ? t.stores[ps[0].store_uid] : undefined;
    const chainUid = store ? store.chain_uid : ps[0].chain_uid;
    const chain = chainUid ? t.chains[chainUid] : undefined;
    if (chain) covered.add(chain.name.toLowerCase());
    out.push({
      store_uid: store?.uid ?? null,
      chain_uid: chain?.uid ?? null,
      label: label(t, store, chain?.uid ?? null),
      amount_cents: pyRound(median(ps.map((p) => p.amount_cents))),
      currency: ps[0].currency,
      count: ps.length,
      last_on: ps[0].seen_on,
      source: 'own',
    });
  }
  const yearAgo = isoDay(new Date(today.getTime() - 365 * DAY));
  const cached = open.filter((o) => o.seen_on >= yearAgo).sort((a, b) => b.seen_on.localeCompare(a.seen_on) || b.id - a.id);
  const chains = new Map(Object.values(t.chains).map((c) => [c.name.toLowerCase(), c]));
  const shops = new Set<string>();
  for (const o of cached) {
    const shop = (o.shop ?? '').toLowerCase();
    if (shops.has(shop) || covered.has(shop)) continue;
    shops.add(shop);
    const chain = chains.get(shop);
    out.push({
      store_uid: null, chain_uid: chain?.uid ?? null, label: chain?.name ?? o.shop, amount_cents: o.amount_cents,
      currency: o.currency, count: 1, last_on: o.seen_on, source: 'open_prices',
    });
  }
  const recent = [...groups.values()].flat();
  return {
    estimate: recent.length
      ? { amount_cents: pyRound(median(recent.map((p) => p.amount_cents))), source: 'own' }
      : cached.length ? { amount_cents: cached[0].amount_cents, source: 'open_prices' } : null,
    estimates: out.sort((a, b) => Number(a.source !== 'own') - Number(b.source !== 'own') || (a.label ?? '').localeCompare(b.label ?? '')),
    prices: own,
    open_prices: cached.slice(0, 20),
    attribution: cached.length ? ATTRIBUTION : null,
  };
}

/** The price of one product at `store` (its branch, else its chain), else anywhere (as prices._entry_cents). */
function productCents(est: Estimates, store: StoreRow | null): number | null {
  if (store) {
    const here = est.estimates.find((e) => e.store_uid === store.uid)
      ?? est.estimates.find((e) => e.store_uid === null && !!store.chain_uid && e.chain_uid === store.chain_uid);
    if (here) return here.amount_cents;
  }
  return est.estimate?.amount_cents ?? null;
}

// Units where the amount counts packs, so the price is multiplied; for 500 g or 2 l the product is the pack.
const COUNTED = new Set([null, undefined, 'pcs', 'pack']);

/** A rough total for a list's open entries at one store (or anywhere); entries without a price are counted. */
export function listTotal(t: Tables, listUid: string, store: StoreRow | null, openOf: (p: ProductRow) => OpenPrice[], today: Date) {
  const cache = new Map<string, Estimates>();
  const cents = (p: ProductRow) => {
    if (!cache.has(p.uid)) cache.set(p.uid, estimates(t, p, openOf(p), today));
    return productCents(cache.get(p.uid)!, store);
  };
  const entryCents = (e: EntryRow): number | null => {
    const product = e.product_uid ? t.products[e.product_uid] : undefined;
    if (product) return cents(product);
    const type = e.type_uid ? t.types[e.type_uid] : undefined;
    if (!type) return null;
    const preferred = type.preferred_product_uid ? t.products[type.preferred_product_uid] : undefined;
    const fromPreferred = preferred ? cents(preferred) : null;
    if (fromPreferred != null) return fromPreferred;
    const known = Object.values(t.products).filter((p) => p.type_uid === type.uid).map(cents).filter((c): c is number => c != null);
    return known.length ? pyRound(median(known)) : null;
  };
  let total = 0;
  let priced = 0;
  let missing = 0;
  for (const e of Object.values(t.entries)) {
    if (e.list_uid !== listUid || e.done) continue;
    const c = entryCents(e);
    if (c == null) {
      missing++;
      continue;
    }
    const times = e.amount && COUNTED.has(e.unit) ? Math.max(1, pyRound(e.amount)) : 1;
    total += c * times;
    priced++;
  }
  return { total_cents: total, priced, missing };
}

/** The price range across an item's products, from what is known already. */
export function typePrices(t: Tables, typeUid: string, openOf: (p: ProductRow) => OpenPrice[], today: Date) {
  return Object.values(t.products)
    .filter((p) => p.type_uid === typeUid)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => ({ product: p, est: estimates(t, p, openOf(p), today).estimate }))
    .filter((r): r is { product: ProductRow; est: NonNullable<Estimates['estimate']> } => r.est != null)
    .sort((a, b) => a.est.amount_cents - b.est.amount_cents);
}

// Store match (#112, store_match.py): history products worth a look in the store being shopped.

export const SALE_DAYS = 14;
const MATCH_LIMIT = 8;

export type Match = { product: ProductRow; reason: 'on_sale' | 'in_aisle'; aisle_uid: string | null; aisle: string | null; price: PriceRow | null };

/** The latest own price per product at this branch, or chain-wide at its chain, since `since`. */
function latestPrices(t: Tables, store: StoreRow, since: string): Map<string, PriceRow> {
  const out = new Map<string, PriceRow>();
  Object.values(t.prices)
    .filter((p) => p.seen_on >= since && (p.store_uid === store.uid || (!p.store_uid && !!store.chain_uid && p.chain_uid === store.chain_uid)))
    .sort((a, b) => a.seen_on.localeCompare(b.seen_on) || (a.id ?? 1e12) - (b.id ?? 1e12))
    .forEach((p) => out.set(p.product_uid, p));
  return out;
}

export function storeMatch(t: Tables, store: StoreRow, listUid: string | null, today: Date): Match[] {
  const open = Object.values(t.entries).filter((e) => !e.done);
  const listedProducts = new Set(open.map((e) => e.product_uid).filter(Boolean));
  const listedTypes = new Set(open.filter((e) => !e.product_uid).map((e) => e.type_uid).filter(Boolean));
  const held = new Map<string, number>();
  for (const s of Object.values(t.stock)) held.set(s.product_uid, (held.get(s.product_uid) ?? 0) + s.quantity);
  // The aisles the list walks: where its open entries are, at this store.
  const walked = new Set(sortEntries(t, listUid ? open.filter((e) => e.list_uid === listUid) : [], store).map((g) => g.aisle_uid).filter(Boolean));
  const prices = latestPrices(t, store, isoDay(new Date(today.getTime() - SALE_DAYS * DAY)));
  const position = new Map(Object.values(t.aisles).map((a) => [a.uid, a.position]));
  const sale: Match[] = [];
  const near: Match[] = [];
  for (const h of Object.values(t.history)) {
    const p = t.products[h.product_uid];
    if (!p || h.never_buy) continue;
    if (listedProducts.has(p.uid) || (p.type_uid && listedTypes.has(p.type_uid))) continue;
    // Where it sits here, the way the list sorts it; "not to be had here" gives no aisle.
    const probe: EntryRow = {
      uid: `match:${p.uid}`, list_uid: '', product_uid: p.uid, chain_uid: null, name: p.name, note: '',
      category: p.category, done: false, reason: 'manual', type_uid: p.type_uid ?? null, form: p.form ?? null,
    };
    const group = sortEntries(t, [probe], store)[0];
    const aisleUid = group?.aisle_uid ?? null;
    const aisle = aisleUid ? t.aisles[aisleUid] : undefined;
    const price = prices.get(p.uid) ?? null;
    const m = { product: p, aisle_uid: aisleUid, aisle: aisle?.name ?? null, price };
    if (price?.discounted) {
      sale.push({ ...m, reason: 'on_sale' });
      continue;
    }
    if ((held.get(p.uid) ?? 0) > 0 || !aisleUid || !walked.has(aisleUid) || group.away || !liked(t, h)) continue;
    near.push({ ...m, reason: 'in_aisle' });
  }
  const byName = (a: Match, b: Match) => a.product.name.toLowerCase().localeCompare(b.product.name.toLowerCase());
  near.sort((a, b) => (position.get(a.aisle_uid ?? '') ?? 0) - (position.get(b.aisle_uid ?? '') ?? 0) || byName(a, b));
  sale.sort(byName);
  return [...sale, ...near].slice(0, MATCH_LIMIT);
}
