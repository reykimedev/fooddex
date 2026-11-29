import type { ChainRow, EntryRow, RuleRow, StoreRow, Tables } from './rows.ts';

/**
 * Where an entry can be bought, the same way as backend/fooddex/availability.py:
 * by default anywhere; `only` rules at chains or branches narrow that down (the most specific subject wins:
 * the entry's own "only at" chain, then its product, then its brand unless the product is sold anywhere,
 * then its type, then its name); `never` rules at a chain or branch rule it out there; `out_today` at a branch
 * rules it out for OUT_TODAY_HOURS.
 */
export const OUT_TODAY_HOURS = 12;

export type Away = 'elsewhere' | 'never_here' | 'out_today';

export type Where = {
  onlyChains: Set<string>;
  onlyStores: Set<string>;
  neverChains: Set<string>;
  neverStores: Set<string>;
  outToday: Set<string>;
};

const itemKey = (name: string) => name.toLowerCase().split(/\s+/).filter(Boolean).join(' ');

type Part = 'product' | 'brand' | 'type' | 'item' | 'tag';

function matches(t: Tables, r: RuleRow, e: EntryRow, tags: Set<string>): Part | null {
  const product = e.product_uid ? t.products[e.product_uid] : undefined;
  if (r.product_uid) return product && product.uid === r.product_uid ? 'product' : null;
  if (r.brand_uid) return product && product.brand_uid === r.brand_uid ? 'brand' : null;
  if (r.type_uid) return e.type_uid === r.type_uid ? 'type' : null;
  if (r.item) return r.item === itemKey(e.name) ? 'item' : null;
  if (r.off_tag) return tags.has(r.off_tag) ? 'tag' : null;
  return null;
}

export function fresh(r: RuleRow, now: Date = new Date()): boolean {
  // A rule made on this phone has no created_at until the server has it: it was made just now.
  if (!r.created_at) return true;
  const created = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(r.created_at) ? r.created_at : `${r.created_at}Z`);
  return now.getTime() - created < OUT_TODAY_HOURS * 3600_000;
}

export function where(t: Tables, e: EntryRow, now: Date = new Date()): Where {
  const w: Where = { onlyChains: new Set(), onlyStores: new Set(), neverChains: new Set(), neverStores: new Set(), outToday: new Set() };
  const product = e.product_uid ? t.products[e.product_uid] : undefined;
  const type = e.type_uid ? t.types[e.type_uid] : undefined;
  const tags = new Set([...(product?.off_categories ?? []), ...(type?.off_tags ?? [])]);
  const only = new Map<Part, { chains: Set<string>; stores: Set<string> }>();
  for (const r of Object.values(t.rules)) {
    const part = matches(t, r, e, tags);
    if (!part) continue;
    if (r.kind === 'only') {
      if (!only.has(part)) only.set(part, { chains: new Set(), stores: new Set() });
      if (r.chain_uid) only.get(part)!.chains.add(r.chain_uid);
      else if (r.store_uid) only.get(part)!.stores.add(r.store_uid);
    } else if (r.kind === 'never') {
      if (r.chain_uid) w.neverChains.add(r.chain_uid);
      else if (r.store_uid) w.neverStores.add(r.store_uid);
    } else if (r.kind === 'out_today' && r.store_uid && fresh(r, now)) {
      w.outToday.add(r.store_uid);
    }
  }
  if (e.chain_uid) {
    w.onlyChains = new Set([e.chain_uid]);
  } else {
    // A product sold anywhere ignores its brand's and type's rules, but not its own.
    const order: Part[] = product?.sold_anywhere ? ['product'] : ['product', 'brand', 'type', 'item'];
    for (const part of order) {
      const o = only.get(part);
      if (o?.chains.size) {
        w.onlyChains = o.chains;
        break;
      }
    }
  }
  for (const part of ['product', 'type', 'item'] as Part[]) {
    const o = only.get(part);
    if (o?.stores.size) {
      w.onlyStores = o.stores;
      break;
    }
  }
  return w;
}

/** null when it can be bought at `store`; otherwise why not. */
export function verdict(w: Where, store: StoreRow | null): Away | null {
  if (!store) return null;
  if (w.outToday.has(store.uid)) return 'out_today';
  if (w.neverStores.has(store.uid) || (store.chain_uid && w.neverChains.has(store.chain_uid))) return 'never_here';
  if ((w.onlyChains.size || w.onlyStores.size) && !w.onlyStores.has(store.uid) && !(store.chain_uid && w.onlyChains.has(store.chain_uid))) {
    return 'elsewhere';
  }
  return null;
}

/** "Coop", "Migros Bahnhof": the places an item sold elsewhere can be had, A to Z. */
export function onlyNames(t: Tables, w: Where): string[] {
  const chains = [...w.onlyChains].map((u) => t.chains[u]).filter((c): c is ChainRow => !!c).map((c) => c.name);
  const stores = [...w.onlyStores]
    .map((u) => t.stores[u])
    .filter((s): s is StoreRow => !!s)
    .map((s) => {
      const chain = s.chain_uid ? t.chains[s.chain_uid] : undefined;
      return chain ? `${chain.name} ${s.name}` : s.name;
    });
  return [...chains, ...stores].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}
