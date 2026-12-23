import { allTags } from '../filters.ts';
import { formCategory, type Form } from '../types.ts';
import { onlyNames, verdict, where, type Away } from './availability.ts';
import type { AisleRow, EntryRow, StoreRow, Tables } from './rows.ts';

export type EntryGroup = {
  title: string;
  aisle_uid: string | null;
  only_at: string | null;
  /** Why it is in the end section: sold only elsewhere, never at this branch, or out of stock today. */
  away: Away | null;
  /** Where it can be had instead (for away = elsewhere). */
  where: string[];
  entries: EntryRow[];
};

const AWAY_TITLES = { never_here: 'Not at this branch', out_today: 'Out of stock today' } as const;

/** A tag compared in any case, like Python's casefold on the server. */
const fold = (tag: string) => tag.trim().toLowerCase();

export const itemKey = (name: string) => name.toLowerCase().split(/\s+/).filter(Boolean).join(' ');

/** What an entry can be placed or ordered by: its own name, then its item's in both languages (services.item_keys). */
function entryKeys(t: Tables, e: EntryRow): string[] {
  const type = e.type_uid ? t.types?.[e.type_uid] : undefined;
  return [e.name, ...(type ? [type.name_de, type.name_en] : [])].map(itemKey);
}

/** The aisles a branch walks: its own when it has them, otherwise its chain's (as services.store_aisles). */
export function storeAisles(t: Tables, store: StoreRow): AisleRow[] {
  const own = store.own_aisles || store.chain_uid == null;
  return Object.values(t.aisles)
    .filter((a) => (own ? a.store_uid === store.uid : a.chain_uid === store.chain_uid))
    .sort((a, b) => a.position - b.position || (a.id ?? 1e9) - (b.id ?? 1e9));
}

/** Item key -> aisle name; the branch's own placements win over its chain's. */
export function storePlacements(t: Tables, store: StoreRow): Map<string, string> {
  const out = new Map<string, string>();
  const all = Object.values(t.placements);
  if (store.chain_uid != null) for (const p of all.filter((p) => p.chain_uid === store.chain_uid)) out.set(p.item, p.aisle_name);
  for (const p of all.filter((p) => p.store_uid === store.uid)) out.set(p.item, p.aisle_name);
  return out;
}

/**
 * Groups entries by aisle in the store's walking order, the same way as services.sorted_entries on the server:
 * a placed item goes to its aisle, frozen and tinned ones to those aisles, then one holding a tag of its item,
 * then the one with its sub-category, otherwise it follows its category;
 * categories no aisle has come next, in the household's category order;
 * what can't be had here comes last (sync/availability.ts): sold only elsewhere, one group per place
 * ("Coop, Denner"), then never at this branch, then out of stock today. Without a store: by category, in that order.
 */
export function sortEntries(t: Tables, entries: EntryRow[], store: StoreRow | null): EntryGroup[] {
  const aisles = store ? storeAisles(t, store) : [];
  const placements = store ? storePlacements(t, store) : new Map<string, string>();
  const byName = new Map(aisles.map((a) => [a.name.toLowerCase(), a]));
  const byCategory = new Map<string, AisleRow>();
  for (const a of aisles) for (const c of a.categories) if (!byCategory.has(c)) byCategory.set(c, a);
  const byTag = new Map<string, AisleRow>();
  for (const a of aisles) for (const tag of a.tags ?? []) if (!byTag.has(fold(tag))) byTag.set(fold(tag), a);
  const groups = new Map<string, { key: [number, string]; group: EntryGroup }>();
  const add = (key: [number, string], make: () => EntryGroup, e: EntryRow) => {
    const k = `${key[0]}\u0000${key[1]}`;
    if (!groups.has(k)) groups.set(k, { key, group: make() });
    groups.get(k)!.group.entries.push(e);
  };
  const order = new Map(Object.values(t.categories ?? {}).map((c) => [c.key, c.position]));
  const sorted = [...entries].sort((a, b) => (a.id ?? 1e12) - (b.id ?? 1e12));
  for (const e of sorted) {
    const w = store ? where(t, e) : null;
    const why = w ? verdict(w, store) : null;
    if (why === 'elsewhere') {
      const names = onlyNames(t, w!);
      const title = names.join(', ');
      add([1e7, title.toLowerCase()], () => ({ title, aisle_uid: null, only_at: title, away: why, where: names, entries: [] }), e);
      continue;
    }
    if (why) {
      add([why === 'never_here' ? 1e7 + 1 : 1e7 + 2, why], () => ({ title: AWAY_TITLES[why], aisle_uid: null, only_at: null, away: why, where: [], entries: [] }), e);
      continue;
    }
    const type = e.type_uid ? t.types?.[e.type_uid] : undefined;
    // Frozen fish is not the Fish that was placed at the counter: the item's place counts for its usual form.
    const keys = (type?.form || null) === (e.form || null) ? entryKeys(t, e) : [itemKey(e.name)];
    const placed = keys.map((k) => placements.get(k)).find(Boolean);
    // Frozen spinach goes to Frozen, tinned to Tins and jars; fresh, chilled and dried follow the category.
    const kept = formCategory[(e.form ?? '') as Form] as string | undefined;
    const category = kept ?? e.category;
    // A section holding one of the item's tags comes before its category's section (#270).
    const tagged = type ? allTags(type).map((x) => byTag.get(fold(x))).find(Boolean) : undefined;
    // Pasta sauce goes to the section holding that sub-category before the one holding Sauces; tinned tuna to
    // the one for tinned fish before the one for tins.
    const sub = type?.subcategory;
    const inKept = kept ? (sub?.startsWith(`${kept}/`) ? byCategory.get(sub) : undefined) ?? byCategory.get(kept) : undefined;
    const aisle = (placed ? byName.get(placed.toLowerCase()) : undefined) ?? inKept ?? tagged
      ?? (sub && !kept ? byCategory.get(sub) : undefined) ?? byCategory.get(category);
    if (aisle) add([aisle.position, aisle.name], () => ({ title: aisle.name, aisle_uid: aisle.uid, only_at: null, away: null, where: [], entries: [] }), e);
    else add([1e6 + (order.get(category) ?? 1e5), category.toLowerCase()], () => ({ title: category, aisle_uid: null, only_at: null, away: null, where: [], entries: [] }), e);
  }
  // Inside a section: the order the household gave its items, then the rest as they came.
  for (const { group } of groups.values()) {
    const order = group.aisle_uid ? t.aisles[group.aisle_uid]?.item_order : undefined;
    if (!order?.length) continue;
    const pos = new Map(order.map((k, i) => [k, i]));
    const rank = (e: EntryRow) => Math.min(...entryKeys(t, e).map((k) => pos.get(k) ?? order.length));
    group.entries.sort((a, b) => rank(a) - rank(b));
  }
  return [...groups.values()]
    .sort((a, b) => a.key[0] - b.key[0] || (a.key[1] < b.key[1] ? -1 : a.key[1] > b.key[1] ? 1 : 0))
    .map((g) => g.group);
}
