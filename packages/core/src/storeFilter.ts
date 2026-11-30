/** Searching and filtering the Stores page (#97). */
import { distance, type Position } from './location.ts';
import type { Chain, Store } from './types.ts';

export type StoreShow = 'all' | 'mine' | 'builtin' | 'nearby';

export interface StoreFilter {
  q?: string;
  show?: StoreShow;
  /** Where the phone is, for "nearby". */
  here?: Position | null;
  /** Metres that count as nearby. */
  radius?: number;
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function storeHit(st: Store, needle: string): boolean {
  return fold(`${st.name} ${st.label} ${st.address ?? ''}`).includes(needle);
}

function near(st: Store, f: StoreFilter): boolean {
  return !!f.here && st.latitude != null && st.longitude != null
    && distance(f.here, { latitude: st.latitude, longitude: st.longitude }) <= (f.radius ?? 3000);
}

/**
 * The chains to show, each with the branches to show. A search matches chain names (all their
 * branches stay), branch names and addresses (only those branches stay); accents don't matter.
 * "mine": chains with branches, and chains the household added. "builtin": the Swiss chains Fooddex
 * ships. "nearby": only branches within the radius of `here`.
 */
export function filterChains(chains: Chain[], f: StoreFilter): Chain[] {
  const needle = fold(f.q?.trim() ?? '');
  const out: Chain[] = [];
  for (const c of chains) {
    if (f.show === 'mine' && !c.stores.length && c.builtin_key) continue;
    if (f.show === 'builtin' && !c.builtin_key) continue;
    let stores = f.show === 'nearby' ? c.stores.filter((st) => near(st, f)) : c.stores;
    if (f.show === 'nearby' && !stores.length) continue;
    if (needle && !fold(c.name).includes(needle)) {
      stores = stores.filter((st) => storeHit(st, needle));
      if (!stores.length) continue;
    }
    out.push(stores === c.stores ? c : { ...c, stores });
  }
  return out;
}

/** Stores of no chain, filtered the same way (they are the household's own, so never "builtin"). */
export function filterStores(stores: Store[], f: StoreFilter): Store[] {
  if (f.show === 'builtin') return [];
  const needle = fold(f.q?.trim() ?? '');
  return stores.filter((st) => (f.show !== 'nearby' || near(st, f)) && (!needle || storeHit(st, needle)));
}
