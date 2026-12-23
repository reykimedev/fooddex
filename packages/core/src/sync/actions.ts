import { similarItem } from '../similarItem.ts';
import { removeRow, type AisleRow, type CategoryRow, type EntryRow, type HistoryRow, type CardRow, type ProductRow, type ReminderRow, type StockRow, type Tables, type TypeRow } from './rows.ts';
import { itemKey } from './sorting.ts';
import { shownLabels } from '../types.ts';
import { tidyTags, typeNamed } from '../filters.ts';
import { REMINDER_KINDS } from '../reminders.ts';

/** The changes a phone can make offline, with the data each one carries (see backend/fooddex/api/sync.py). */
export type ActionData = {
  'list.create': { name: string };
  'list.update': { name?: string; auto_store?: boolean };
  'list.delete': Record<string, never>;
  'list.clear_done': { entry_uids: string[] };
  'entry.create': {
    list_uid: string;
    name: string;
    note?: string;
    category?: string;
    product_uid?: string | null;
    chain_uid?: string | null;
    type_uid?: string | null;
  } & EntryExtras;
  'entry.update': {
    name?: string;
    note?: string;
    category?: string;
    done?: boolean;
    chain_uid?: string | null;
    /** Another product of the type, or null for any. */
    product_uid?: string | null;
    /** Ticked off in this branch: remembered on the server for "where to get it". */
    store_uid?: string | null;
  } & EntryExtras;
  'entry.delete': Record<string, never>;
  'product.create': {
    name: string;
    barcode?: string | null;
    brand?: string | null;
    category?: string;
    icon?: string | null;
    colour?: string | null;
    min_stock?: number;
    min_fill?: number;
    auto_list?: boolean;
    list_uid?: string | null;
    type_uid?: string | null;
  } & ProductDetails;
  'product.update': {
    name?: string;
    category?: string;
    icon?: string | null;
    colour?: string | null;
    min_stock?: number;
    min_fill?: number;
    auto_list?: boolean;
    favourite?: boolean;
    list_uid?: string | null;
    type_uid?: string | null;
  } & ProductDetails;
  // The action's uid is the product's: each product has one history row (#256).
  'history.add': Record<string, never>;
  /** The member's own rating; both empty removes it. `user_id` is who this phone is signed in as (the server uses the session). */
  'history.rate': { stars: number | null; note: string | null; user_id?: number | null };
  'history.never_buy': { never_buy: boolean; user_id?: number | null; user_name?: string | null };
  'type.create': TypeFields & { name_de: string; list_uid?: string | null };
  'type.update': TypeFields & { list_uid?: string | null; preferred_product_uid?: string | null; hidden?: boolean; favourite?: boolean };
  'type.delete': Record<string, never>;
  'place.create': {
    name: string;
    kind?: 'place' | 'box';
    parent_uid?: string | null;
    icon?: string;
    colour?: string;
    label_code?: string | null;
    check_every_days?: number | null;
  };
  'place.update': { name?: string; icon?: string; colour?: string; label_code?: string | null; check_every_days?: number | null; position?: number };
  'place.checked': Record<string, never>;
  'place.delete': Record<string, never>;
  'stock.add': {
    product_uid: string;
    place_uid: string;
    quantity?: number;
    unit?: string;
    expires_on?: string | null;
    package_amount?: number | null;
    package_unit?: string | null;
    fill_percent?: number | null;
  };
  'stock.use': { amount?: number; entry_uid?: string | null };
  'stock.move': { place_uid: string };
  /** Removed from its place (thrown away, or a used-up row nobody wants to keep). */
  'stock.delete': Record<string, never>;
  /** "Not here" in the shop: one place (chain or branch), one subject, one kind. */
  'rule.create': {
    chain_uid?: string | null;
    store_uid?: string | null;
    kind: 'only' | 'never' | 'out_today';
    brand_uid?: string | null;
    product_uid?: string | null;
    type_uid?: string | null;
    item?: string | null;
    off_tag?: string | null;
  };
  'rule.delete': Record<string, never>;
  'category.create': CategoryFields & { name_de: string; parent?: string };
  'category.update': CategoryFields & { position?: number; hidden?: boolean };
  /** Where the household's own category's items go; "Other" when left out. */
  'category.delete': { into_uid?: string | null };
  // Stores, chains, aisles, placements and brands, edited offline (#258).
  'chain.create': { name: string; colour?: string };
  'chain.update': { name?: string; colour?: string; kind?: string; website?: string | null };
  'chain.delete': Record<string, never>;
  'store.create': { name: string; chain_uid?: string | null; latitude?: number | null; longitude?: number | null };
  'store.update': { name?: string; latitude?: number | null; longitude?: number | null; address?: string | null };
  'store.delete': Record<string, never>;
  /** Own aisles for a branch, copied from its chain's; `aisle_uids` names the copies in walking order. */
  'store.customise': { aisle_uids: string[] };
  'store.inherit': Record<string, never>;
  'aisle.create': { chain_uid?: string | null; store_uid?: string | null; name: string; categories?: string[]; tags?: string[] };
  'aisle.update': { name?: string; categories?: string[]; tags?: string[]; item_order?: string[] };
  'aisle.delete': Record<string, never>;
  /** The walking order of one chain or branch (the action's uid is the first aisle's). */
  'aisle.order': { aisle_uids: string[] };
  'placement.set': { chain_uid?: string | null; store_uid?: string | null; item: string; aisle_name: string };
  'placement.delete': Record<string, never>;
  'brand.create': { name: string; off_tag?: string | null };
  /** `chain_uids`: the chains its products are sold at; [] means anywhere. */
  'brand.update': { name?: string; chain_uids?: string[] };
  'brand.delete': Record<string, never>;
  /** The stores a list is shopped at (the action's uid is the list's). */
  'list.stores': { store_uids: string[] };
  /** A price seen in a store (#259); the action's uid is the new price's. */
  'price.add': {
    product_uid: string;
    store_uid?: string | null;
    chain_uid?: string | null;
    amount_cents: number;
    seen_on?: string;
    discounted?: boolean;
    source?: 'manual' | 'receipt';
  };
  'price.delete': Record<string, never>;
  /** Put a reminder away (#260), by its key; the action's uid is the member's reminder row's. */
  'reminder.dismiss': { key: string; kind: ReminderRow['kind']; title: string; detail?: Record<string, unknown>; user_id?: number | null };
  /** The member's reminder switches (#260); the action's uid is their settings row's. */
  'reminder.settings': {
    kinds?: string[];
    expiring_days?: number;
    quiet_from?: string | null;
    quiet_until?: string | null;
    digest_at?: string | null;
    user_id?: number | null;
  };
  /** A store card (#261); the action's uid is the card's. Who adds it owns it. */
  'card.create': { name: string; number: string; format?: CardRow['format']; chain_uid?: string | null; shared?: boolean; user_id?: number | null };
  'card.update': { name?: string; number?: string; format?: CardRow['format']; chain_uid?: string | null; shared?: boolean };
  'card.delete': Record<string, never>;
  'stock.merge': { from_uid: string; entry_uid?: string | null };
  'stock.update': { package_amount?: number | null; package_unit?: string | null; fill_percent?: number | null; opened_on?: string | null };
};
export type ActionType = keyof ActionData;

type EntryExtras = { form?: string | null; labels?: string[]; amount?: number | null; unit?: string | null };
/** What Open Food Facts fills in on a product; all editable. */
export type ProductDetails = {
  package_amount?: number | null;
  package_unit?: string | null;
  pack_count?: number | null;
  labels?: string[];
  allergens?: string[];
  traces?: string[];
  nutrition?: Record<string, number>;
  nutriscore?: string | null;
  nova?: number | null;
  storage?: string | null;
  form?: string | null;
};
type CategoryFields = { name_de?: string; name_en?: string; icon?: string | null; colour?: string | null };
type TypeFields = {
  name_de?: string;
  name_en?: string;
  category?: string;
  subcategory?: string | null;
  icon?: string | null;
  colour?: string | null;
  form?: string | null;
  off_tags?: string[];
  tags?: string[];
  min_stock?: number;
  min_fill?: number;
  repeat_every?: number;
  repeat_unit?: 'day' | 'week' | 'month';
  repeat_next?: string | null;
  auto_list?: boolean;
};

export type Action<T extends ActionType = ActionType> = {
  /** Made once on the phone; the server applies each id only once. */
  id: string;
  type: T;
  /** The row the action is about (for a create: the new row's uid). */
  uid: string;
  data: ActionData[T];
  /**
   * When the change was made, on the phone's hybrid clock (sync/clock.ts). When two changes set the same
   * field, the server keeps the newer one, whichever arrives last.
   */
  at: string;
};

export type ActionResult = {
  id: string;
  uid: string;
  status: 'applied' | 'merged' | 'skipped' | 'rejected';
  into?: string;
  /** Fields a newer change on the server kept: this action's value for them was dropped. */
  kept?: string[];
  code?: string;
  message?: string;
};

/** Follow merges the server reported (a second "Milk" became the first one). */
export const resolve = (aliases: Record<string, string>, uid: string | null | undefined): string | null | undefined =>
  uid ? (aliases[uid] ?? uid) : uid;

function defined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function setFields<T extends object>(row: T, fields: object): T {
  return { ...row, ...defined(fields) };
}

/** The list a product goes on when it runs out: its own, else the first list. */
function restockList(t: Tables, product: ProductRow): string | undefined {
  if (product.list_uid && t.lists[product.list_uid]) return product.list_uid;
  return Object.values(t.lists).sort((a, b) => a.position - b.position || (a.id ?? 1e9) - (b.id ?? 1e9))[0]?.uid;
}

function inStock(t: Tables, productUid: string): number {
  return Object.values(t.stock)
    .filter((s) => s.product_uid === productUid)
    .reduce((sum, s) => sum + s.quantity, 0);
}

/** Every product of the type together: 1 whole milk and 1 UHT milk are 2 milk. */
function typeInStock(t: Tables, typeUid: string): number {
  return Object.values(t.stock)
    .filter((s) => t.products[s.product_uid]?.type_uid === typeUid)
    .reduce((sum, s) => sum + s.quantity, 0);
}

/** A typed "Milch" or "milk" names the Milk type (as services.type_by_name). */
export function typeByName(t: Tables, name: string): TypeRow | undefined {
  const key = itemKey(name);
  return typeNamed(Object.values(t.types).filter((x) => !x.hidden), key);
}

const keepShown = (labels: string[] | undefined) => (labels ?? []).filter((l) => l in shownLabels);

/** How much is left in packages, an open one counted by how full it is (as services._level). */
function level(rows: StockRow[]): number {
  return rows.reduce((sum, s) => sum + s.quantity - (s.fill_percent != null && s.quantity > 0 ? (100 - s.fill_percent) / 100 : 0), 0);
}

function rule(autoList: boolean | undefined, minStock: number, left: number, minFill = 0, fill?: number): 'used_up' | 'restock' | null {
  if (autoList === false) return null;
  if (left <= 0) return 'used_up';
  if (minStock && left <= minStock) return 'restock';
  // "Below 20 %": the open one is down to the item's fill level (#92).
  if (minFill && fill !== undefined && fill <= minFill / 100) return 'restock';
  return null;
}

/** Putting a product into a type hands restocking to the type, unless the same change sets its own rule. */
function handToType(p: ProductRow, typeUid: string | null, d: { auto_list?: boolean; min_stock?: number }): ProductRow {
  if (!typeUid || p.type_uid) return { ...p, type_uid: typeUid };
  const ownMinimum = (d.min_stock ?? 0) > 0;
  return {
    ...p,
    type_uid: typeUid,
    auto_list: d.auto_list !== undefined || ownMinimum ? p.auto_list : false,
    min_stock: d.min_stock !== undefined ? p.min_stock : 0,
  };
}

/** One open entry per type (as services.put_type_on_list); a wanted product is added to an open one. */
function putTypeOnList(t: Tables, type: TypeRow, reason: 'used_up' | 'restock', product: ProductRow | null, entryUid: string | null): string | null {
  const listUid = type.list_uid && t.lists[type.list_uid] ? type.list_uid : restockList(t, { list_uid: null } as ProductRow);
  if (!listUid) return null;
  const open = Object.values(t.entries).find((e) => e.list_uid === listUid && e.type_uid === type.uid && !e.done);
  if (open) {
    if (product && !open.product_uid) {
      t.entries[open.uid] = { ...open, product_uid: product.uid, form: open.form ?? product.form ?? null, labels: open.labels?.length ? open.labels : keepShown(product.labels) };
    }
    return null;
  }
  if (!entryUid) return null;
  const linked = product ?? (type.preferred_product_uid ? t.products[type.preferred_product_uid] : undefined) ?? null;
  t.entries[entryUid] = {
    uid: entryUid,
    list_uid: listUid,
    product_uid: linked?.uid ?? null,
    type_uid: type.uid,
    chain_uid: null,
    name: type.name_de,
    note: '',
    category: type.category,
    form: linked?.form ?? type.form ?? null,
    labels: linked ? keepShown(linked.labels) : [],
    done: false,
    reason,
  };
  return entryUid;
}

/** Bringing a product home ticks off its own open entries and its type's that don't ask for another product. */
/** The product's history row, made on the phone when it has none yet (as fooddex.history.entry). */
export function historyOf(t: Tables, productUid: string, at: string): HistoryRow {
  const known = Object.values(t.history).find((h) => h.product_uid === productUid);
  if (known) return known;
  const uid = `${productUid}:history`;
  t.history[uid] = {
    uid, product_uid: productUid, first_seen_at: at, last_added_at: null, times_added: 0, last_bought_at: null,
    never_buy: false, never_buy_by: null, never_buy_at: null,
  };
  return t.history[uid];
}

function tickBought(t: Tables, p: ProductRow): void {
  for (const e of Object.values(t.entries)) {
    if (e.done) continue;
    const own = e.product_uid === p.uid;
    const ofType = !!p.type_uid && e.type_uid === p.type_uid && (!e.product_uid || e.product_uid === p.uid);
    if (own || ofType) t.entries[e.uid] = { ...e, done: true };
  }
}

/**
 * Applies a queued action to the phone's copy the way the server will, so the screen updates at once.
 * The server's answer wins at the next pull. Mutates `t`; `aliases` collects local merges.
 */
/** The category with this key or name, any case (as fooddex.categories.find); names among `parent`'s sub-categories. */
export function categoryByName(t: Tables, name: string, exceptUid?: string, parent: string | null = null): CategoryRow | undefined {
  const n = name.trim().toLowerCase();
  if (!n) return undefined;
  return Object.values(t.categories).find(
    (c) => c.uid !== exceptUid
      && (c.key.toLowerCase() === n || ((c.parent ?? null) === parent && [c.name_en, c.name_de].some((v) => v.toLowerCase() === n))),
  );
}

// Rows whose `category` the server turns into a category key before it stores them.
const categorised: Partial<Record<string, 'products' | 'types' | 'entries'>> = { product: 'products', type: 'types', entry: 'entries' };

export function applyLocal(t: Tables, a: Action, aliases: Record<string, string>): void {
  applyOne(t, a, aliases);
  const table = categorised[a.type.split('.')[0]];
  const row = table ? (t[table] as Record<string, { category: string }>)[resolve(aliases, a.uid)!] : undefined;
  if (row && table) {
    // "milchprodukte" or a renamed category's new name is the category's key, as on the server.
    const known = categoryByName(t, row.category);
    const key = known ? known.parent ?? known.key : (row.category.trim() || 'Other');
    if (key !== row.category) (t[table] as Record<string, unknown>)[resolve(aliases, a.uid)!] = { ...row, category: key };
  }
  oneCategoryPerItem(t, a, resolve(aliases, a.uid)!);
  // A sub-category belongs to its category: an item that moved to another one has none.
  if (!table) return;
  for (const x of Object.values(t.types)) {
    if (x.subcategory && !x.subcategory.startsWith(`${x.category}/`)) t.types[x.uid] = { ...x, subcategory: null };
  }
}

/**
 * One category per item, as services.follow_type_category: a product in an item takes the item's
 * category, a category set on such a product moves the whole item, and an item's products and open
 * entries are in its category.
 */
function oneCategoryPerItem(t: Tables, a: Action, uid: string): void {
  let type: TypeRow | undefined;
  if (a.type === 'product.create' || a.type === 'product.update') {
    const p = t.products[uid];
    type = p?.type_uid ? t.types[p.type_uid] : undefined;
    if (!p || !type) return;
    const sent = (a.data as { category?: string }).category !== undefined;
    if (sent && p.category !== type.category) t.types[type.uid] = type = { ...type, category: p.category };
    else if (p.category !== type.category) t.products[uid] = { ...p, category: type.category };
  } else if (a.type === 'type.update' && ['category', 'subcategory'].some((k) => k in a.data)) {
    type = t.types[uid];
  }
  if (!type) return;
  const category = type.category;
  for (const p of Object.values(t.products)) if (p.type_uid === type.uid && p.category !== category) t.products[p.uid] = { ...p, category };
  for (const e of Object.values(t.entries)) {
    if (e.type_uid === type.uid && !e.done && e.category !== category) t.entries[e.uid] = { ...e, category };
  }
}

function dropSubCategory(t: Tables, c: CategoryRow): void {
  for (const x of Object.values(t.types)) if (x.subcategory === c.key) t.types[x.uid] = { ...x, subcategory: null };
  for (const a of Object.values(t.aisles)) {
    if (a.categories.includes(c.key)) t.aisles[a.uid] = { ...a, categories: a.categories.filter((k) => k !== c.key) };
  }
  removeRow(t, 'categories', c.uid);
}

function moveCategory(t: Tables, from: string, to: string): void {
  for (const table of ['products', 'types', 'entries'] as const) {
    const rows = t[table] as Record<string, { uid: string; category: string }>;
    for (const r of Object.values(rows)) if (r.category === from) rows[r.uid] = { ...r, category: to };
  }
  for (const a of Object.values(t.aisles)) {
    if (a.categories.includes(from)) t.aisles[a.uid] = { ...a, categories: [...new Set(a.categories.map((c) => (c === from ? to : c)))] };
  }
}

function applyOne(t: Tables, a: Action, aliases: Record<string, string>): void {
  const uid = resolve(aliases, a.uid)!;
  const ref = (u: string | null | undefined) => resolve(aliases, u) ?? null;
  switch (a.type) {
    case 'list.create': {
      const d = a.data as ActionData['list.create'];
      if (!t.lists[uid]) t.lists[uid] = { uid, name: d.name, position: Object.keys(t.lists).length, auto_store: true, store_uids: [] };
      return;
    }
    case 'list.update':
      if (t.lists[uid]) t.lists[uid] = setFields(t.lists[uid], a.data);
      return;
    case 'list.delete':
      removeRow(t, 'lists', uid);
      return;
    case 'list.clear_done': {
      const d = a.data as ActionData['list.clear_done'];
      for (const e of d.entry_uids.map((u) => t.entries[ref(u)!])) {
        if (e && e.list_uid === uid && e.done) removeRow(t, 'entries', e.uid);
      }
      return;
    }
    case 'entry.create': {
      const d = a.data as ActionData['entry.create'];
      const listUid = ref(d.list_uid);
      if (t.entries[uid] || !listUid || !t.lists[listUid]) return;
      const productUid = ref(d.product_uid);
      const typeUid = ref(d.type_uid);
      // An unknown name becomes the household's own item on the server; its uid comes with the next pull.
      const type = (typeUid ? t.types[typeUid] : undefined) ?? typeByName(t, d.name);
      const dup = Object.values(t.entries).find(
        (e) =>
          e.list_uid === listUid &&
          !e.done &&
          (type ? e.type_uid === type.uid : productUid ? e.product_uid === productUid : e.name.toLowerCase() === d.name.toLowerCase()),
      );
      if (dup) {
        const merged = { ...dup };
        if (d.note && !dup.note.includes(d.note)) merged.note = dup.note ? `${dup.note}; ${d.note}` : d.note;
        if (productUid && !dup.product_uid) merged.product_uid = productUid;
        t.entries[dup.uid] = merged;
        aliases[uid] = dup.uid;
        return;
      }
      t.entries[uid] = {
        uid,
        list_uid: listUid,
        product_uid: productUid,
        type_uid: type?.uid ?? null,
        chain_uid: ref(d.chain_uid),
        name: d.name,
        note: d.note ?? '',
        category: d.category ?? type?.category ?? 'Other',
        form: d.form ?? type?.form ?? null,
        labels: d.labels ?? [],
        amount: d.amount ?? null,
        unit: d.unit ?? null,
        done: false,
        reason: 'manual',
      };
      return;
    }
    case 'entry.update': {
      const e = t.entries[uid];
      if (!e) return;
      const d = { ...(a.data as ActionData['entry.update']) };
      if ('chain_uid' in d) d.chain_uid = ref(d.chain_uid);
      if ('product_uid' in d) d.product_uid = ref(d.product_uid);
      delete d.store_uid;
      t.entries[uid] = setFields(e, d) as EntryRow;
      // Ticked off: bought, as fooddex.history.bought (an entry for an exact product only).
      const product = t.entries[uid].product_uid;
      if (d.done === true && !e.done && product && t.products[product]) {
        const h = historyOf(t, product, a.at);
        t.history[h.uid] = { ...h, last_bought_at: a.at };
      }
      return;
    }
    case 'entry.delete':
      removeRow(t, 'entries', uid);
      return;
    case 'product.create': {
      const d = a.data as ActionData['product.create'];
      if (t.products[uid]) return;
      const known = d.barcode ? Object.values(t.products).find((p) => p.barcode === d.barcode) : undefined;
      if (known) {
        aliases[uid] = known.uid;
        return;
      }
      const { list_uid: _list, type_uid: _type, ...details } = d;
      const row: ProductRow = {
        ...details,
        uid,
        name: d.name,
        barcode: d.barcode ?? null,
        brand: d.brand ?? null,
        category: d.category ?? 'Other',
        icon: d.icon ?? null,
        colour: d.colour ?? null,
        min_stock: d.min_stock ?? 0,
        min_fill: d.min_fill ?? 0,
        auto_list: d.auto_list ?? true,
        list_uid: ref(d.list_uid),
        source: 'manual',
        type_uid: null,
      };
      t.products[uid] = handToType(row, ref(d.type_uid) ?? null, d);
      return;
    }
    case 'product.update': {
      const p = t.products[uid];
      if (!p) return;
      const { type_uid: typeUid, ...d } = { ...(a.data as ActionData['product.update']) };
      if ('list_uid' in d) d.list_uid = ref(d.list_uid);
      let next = setFields(p, d) as ProductRow;
      if (typeUid !== undefined) next = handToType(next, ref(typeUid) ?? null, d);
      // One category per item: a product in an item takes the item's (as services.follow_type_category).
      const type = next.type_uid ? t.types[next.type_uid] : undefined;
      if (type && d.category === undefined) next = { ...next, category: type.category };
      t.products[uid] = next;
      return;
    }
    case 'history.add':
      if (t.products[uid]) historyOf(t, uid, a.at);
      return;
    case 'history.rate': {
      const d = a.data as ActionData['history.rate'];
      if (!t.products[uid] || d.user_id == null) return;
      const h = historyOf(t, uid, a.at);
      const mine = Object.values(t.ratings).find((r) => r.history_uid === h.uid && r.user_id === d.user_id);
      const note = d.note?.trim() || null;
      if (d.stars == null && !note) {
        if (mine) removeRow(t, 'ratings', mine.uid);
        return;
      }
      const rid = mine?.uid ?? `${h.uid}:${d.user_id}`;
      t.ratings[rid] = { ...mine, uid: rid, history_uid: h.uid, user_id: d.user_id, stars: d.stars, note, updated_at: a.at };
      return;
    }
    case 'history.never_buy': {
      const d = a.data as ActionData['history.never_buy'];
      if (!t.products[uid]) return;
      const h = historyOf(t, uid, a.at);
      t.history[h.uid] = {
        ...h,
        never_buy: d.never_buy,
        never_buy_by: d.never_buy ? (d.user_id ?? null) : null,
        never_buy_by_name: d.never_buy ? (d.user_name ?? null) : null,
        never_buy_at: d.never_buy ? a.at : null,
      };
      return;
    }
    case 'type.create': {
      const d = a.data as ActionData['type.create'];
      if (t.types[uid]) return;
      const nameEn = d.name_en ?? d.name_de;
      const known = typeByName(t, d.name_de) ?? typeByName(t, nameEn);
      if (known) {
        aliases[uid] = known.uid;
        return;
      }
      // Nobody chose a category: the one of the item it is most like (as similar_item.place).
      const own = Object.values(t.types);
      const like = d.category === undefined ? similarItem(own, d.name_de) ?? similarItem(own, nameEn) : null;
      t.types[uid] = {
        uid,
        key: null,
        name_de: d.name_de,
        name_en: nameEn,
        category: d.category ?? like?.category ?? 'Other',
        subcategory: like ? like.subcategory ?? null : d.subcategory ?? null,
        icon: d.icon ?? like?.icon ?? null,
        colour: d.colour ?? null,
        off_tags: d.off_tags ?? [],
        tags: tidyTags(d.tags ?? []),
        form: d.form ?? null,
        min_stock: d.min_stock ?? 0,
        min_fill: d.min_fill ?? 0,
        auto_list: d.auto_list ?? true,
        list_uid: ref(d.list_uid),
        preferred_product_uid: null,
        hidden: false,
      };
      return;
    }
    case 'type.update': {
      const x = t.types[uid];
      if (!x) return;
      const d = { ...(a.data as ActionData['type.update']) };
      if ('list_uid' in d) d.list_uid = ref(d.list_uid);
      if ('preferred_product_uid' in d) d.preferred_product_uid = ref(d.preferred_product_uid);
      if (d.tags) d.tags = tidyTags(d.tags);
      // A sub-category of another category moves the item there (as services.edit_type).
      const sub = d.subcategory ? Object.values(t.categories).find((c) => c.key === d.subcategory) : undefined;
      if (sub?.parent && d.category === undefined) d.category = sub.parent;
      t.types[uid] = { ...x, ...d } as TypeRow;
      return;
    }
    case 'type.delete': {
      const x = t.types[uid];
      if (!x) return;
      if (!x.key) {
        removeRow(t, 'types', uid);
        return;
      }
      // A starter item is hidden (an update would bring it back otherwise); its products lose the type.
      t.types[uid] = { ...x, hidden: true };
      for (const p of Object.values(t.products)) if (p.type_uid === uid) t.products[p.uid] = { ...p, type_uid: null };
      return;
    }
    case 'category.create': {
      const d = a.data as ActionData['category.create'];
      if (t.categories[uid]) return;
      const parent = d.parent ?? null;
      const known = categoryByName(t, d.name_de, undefined, parent) ?? categoryByName(t, d.name_en ?? d.name_de, undefined, parent);
      if (known) {
        aliases[uid] = known.uid;
        return;
      }
      const name = (d.name_en ?? d.name_de).trim();
      const last = Math.max(-1, ...Object.values(t.categories).filter((c) => (c.parent ?? null) === parent).map((c) => c.position));
      t.categories[uid] = {
        uid,
        key: parent ? `${parent}/${name}`.slice(0, 60) : name,
        parent,
        name_en: name,
        name_de: d.name_de,
        icon: d.icon ?? null,
        colour: d.colour ?? null,
        position: last + 1,
        starter: false,
        hidden: false,
      };
      return;
    }
    case 'category.update':
      if (t.categories[uid]) t.categories[uid] = setFields(t.categories[uid], a.data);
      return;
    case 'category.delete': {
      const c = t.categories[uid];
      if (!c || c.key === 'Other') return;
      if (c.starter) {
        t.categories[uid] = { ...c, hidden: true };
        return;
      }
      // Its sub-categories go with it; a sub-category's items stay in the category.
      for (const sub of c.parent ? [c] : Object.values(t.categories).filter((x) => x.parent === c.key)) dropSubCategory(t, sub);
      if (c.parent) return;
      const d = a.data as ActionData['category.delete'];
      const into = d.into_uid ? t.categories[ref(d.into_uid) ?? ''] : undefined;
      moveCategory(t, c.key, into && into.uid !== uid ? into.key : 'Other');
      removeRow(t, 'categories', uid);
      return;
    }
    case 'place.create': {
      const d = a.data as ActionData['place.create'];
      if (t.places[uid]) return;
      t.places[uid] = {
        uid,
        name: d.name,
        kind: d.kind ?? 'place',
        parent_uid: ref(d.parent_uid),
        icon: d.icon ?? 'jar',
        colour: d.colour ?? 'mint',
        label_code: d.label_code ?? null,
        check_every_days: d.check_every_days ?? null,
        last_checked_at: null,
        position: 0,
      };
      return;
    }
    case 'place.update':
      if (t.places[uid]) t.places[uid] = setFields(t.places[uid], a.data);
      return;
    case 'place.delete':
      removeRow(t, 'places', uid);
      return;
    case 'place.checked':
      if (t.places[uid]) t.places[uid] = { ...t.places[uid], last_checked_at: a.at };
      return;
    case 'stock.add': {
      const d = a.data as ActionData['stock.add'];
      const productUid = ref(d.product_uid)!;
      const placeUid = ref(d.place_uid)!;
      if (t.stock[uid] || !t.products[productUid] || !t.places[placeUid]) return;
      const unit = d.unit ?? 'pcs';
      const expires = d.expires_on ?? null;
      // As services.add_stock: without a size the product's, and another size is another batch.
      const product = t.products[productUid];
      const size = d.package_amount ?? product.package_amount ?? null;
      const sizeUnit = size == null ? null : d.package_amount != null ? (d.package_unit ?? null) : (product.package_unit ?? null);
      const batch = Object.values(t.stock).find(
        (s) =>
          s.product_uid === productUid &&
          s.place_uid === placeUid &&
          s.unit === unit &&
          s.expires_on === expires &&
          (s.package_amount ?? null) === size &&
          (s.package_unit ?? null) === sizeUnit,
      );
      tickBought(t, t.products[productUid]);
      // Put in stock, as fooddex.history.added.
      const h = historyOf(t, productUid, a.at);
      t.history[h.uid] = { ...h, last_added_at: a.at, times_added: (h.times_added ?? 0) + 1 };
      // A used-up row of the same thing here (left at 0) is filled again, as services.add_stock does.
      const empty = batch ? undefined : Object.values(t.stock).find(
        (s) => s.product_uid === productUid && s.place_uid === placeUid && s.unit === unit && s.quantity <= 0,
      );
      if (empty) {
        t.stock[empty.uid] = { ...empty, quantity: d.quantity ?? 1, expires_on: expires };
        aliases[uid] = empty.uid;
        return;
      }
      if (batch) {
        t.stock[batch.uid] = { ...batch, quantity: batch.quantity + (d.quantity ?? 1) };
        aliases[uid] = batch.uid;
        return;
      }
      t.stock[uid] = {
        uid,
        product_uid: productUid,
        place_uid: placeUid,
        quantity: d.quantity ?? 1,
        unit,
        expires_on: expires,
        opened_on: null,
        package_amount: size,
        package_unit: sizeUnit,
        fill_percent: d.fill_percent ?? null,
      };
      return;
    }
    case 'stock.use': {
      const d = a.data as ActionData['stock.use'];
      const item = t.stock[uid];
      if (!item) return;
      const rest = Math.round((item.quantity - Math.min(d.amount ?? 1, item.quantity)) * 1000) / 1000;
      // Used up, it stays in its place at 0 until someone removes it.
      if (rest <= 0) t.stock[uid] = { ...item, quantity: 0, opened_on: null, fill_percent: null } as StockRow;
      // The open one is used up, the next is full (as services.use).
      else t.stock[uid] = { ...item, quantity: rest, fill_percent: (d.amount ?? 1) >= 1 ? null : (item.fill_percent ?? null) } as StockRow;
      const product = t.products[item.product_uid];
      if (!product) return;
      const left = inStock(t, product.uid);
      const fill = level(Object.values(t.stock).filter((x) => x.product_uid === product.uid));
      const type = product.type_uid ? t.types[product.type_uid] : undefined;
      if (!type || type.hidden) {
        const reason = rule(product.auto_list, product.min_stock, left, product.min_fill, fill);
        const listUid = restockList(t, product);
        if (!reason || !listUid || !d.entry_uid) return;
        const open = Object.values(t.entries).some((e) => e.list_uid === listUid && e.product_uid === product.uid && !e.done);
        if (!open) {
          t.entries[d.entry_uid] = {
            uid: d.entry_uid,
            list_uid: listUid,
            product_uid: product.uid,
            chain_uid: null,
            name: product.name,
            note: '',
            category: product.category,
            form: product.form ?? null,
            labels: keepShown(product.labels),
            done: false,
            reason,
          };
        }
        return;
      }
      // Two rules (as services.use): the type's, all its products counting, and the product's own.
      const entryUid = d.entry_uid ?? null;
      const typeLevel = level(Object.values(t.stock).filter((x) => t.products[x.product_uid]?.type_uid === type.uid));
      const typeReason = rule(type.auto_list, type.min_stock, typeInStock(t, type.uid), type.min_fill, typeLevel);
      const added = typeReason ? putTypeOnList(t, type, typeReason, null, entryUid) : null;
      const ownReason = rule(product.auto_list, product.min_stock, left, product.min_fill, fill);
      if (ownReason) putTypeOnList(t, type, ownReason, product, added ? null : entryUid);
      return;
    }
    case 'stock.move': {
      const d = a.data as ActionData['stock.move'];
      const item = t.stock[uid];
      const placeUid = ref(d.place_uid);
      if (item && placeUid && t.places[placeUid]) t.stock[uid] = { ...item, place_uid: placeUid };
      return;
    }
    case 'stock.delete':
      removeRow(t, 'stock', uid);
      return;
    case 'rule.create': {
      const d = a.data as ActionData['rule.create'];
      if (t.rules[uid]) return;
      t.rules[uid] = {
        uid,
        chain_uid: ref(d.chain_uid),
        store_uid: ref(d.store_uid),
        kind: d.kind,
        brand_uid: ref(d.brand_uid),
        product_uid: ref(d.product_uid),
        type_uid: ref(d.type_uid),
        item: d.item ? itemKey(d.item) : null,
        off_tag: d.off_tag ?? null,
      };
      return;
    }
    case 'rule.delete':
      removeRow(t, 'rules', uid);
      return;
    case 'stock.merge': {
      // As services.merge_open: what fits goes in, the rest stays; an emptied package is used up.
      const d = a.data as ActionData['stock.merge'];
      const into = t.stock[uid];
      const fromUid = ref(d.from_uid);
      const source = fromUid ? t.stock[fromUid] : undefined;
      if (!into || !source || into.uid === source.uid || into.fill_percent == null || source.fill_percent == null) return;
      const total = into.fill_percent + source.fill_percent;
      t.stock[uid] = { ...into, fill_percent: total < 100 ? total : null };
      if (total > 100) {
        t.stock[source.uid] = { ...source, fill_percent: total - 100 };
        return;
      }
      applyLocal(t, { ...a, type: 'stock.use', uid: source.uid, data: { amount: Math.min(1, source.quantity), entry_uid: d.entry_uid ?? null } }, aliases);
      return;
    }
    case 'stock.update': {
      const d = a.data as ActionData['stock.update'];
      const item = t.stock[uid];
      if (!item) return;
      const next = { ...item, ...d };
      if (next.package_amount == null) next.package_unit = null;
      // A fill level below full opens it today, as on the server.
      if (!('opened_on' in d) && next.opened_on == null && (next.fill_percent ?? 100) < 100) next.opened_on = new Date().toISOString().slice(0, 10);
      t.stock[uid] = next;
      return;
    }
    default:
      applyStores(t, a, uid, ref, aliases);
  }
}

/** A category sits in one aisle per chain or branch: putting it in this one takes it out of the others. */
function takeCategories(t: Tables, aisle: AisleRow, categories: string[]): AisleRow {
  const cats = [...new Set(categories.map((c) => c.trim()).filter(Boolean))];
  for (const other of Object.values(t.aisles)) {
    if (other.uid === aisle.uid || other.chain_uid !== aisle.chain_uid || other.store_uid !== aisle.store_uid) continue;
    if (other.categories.some((c) => cats.includes(c))) t.aisles[other.uid] = { ...other, categories: other.categories.filter((c) => !cats.includes(c)) };
  }
  return { ...aisle, categories: cats };
}

/** Like categories, a tag sits in one aisle per chain or branch (any case). */
function takeTags(t: Tables, aisle: AisleRow, tags: string[]): AisleRow {
  const kept: string[] = [];
  const keys = new Set<string>();
  for (const tag of tags.map((x) => x.trim())) if (tag && !keys.has(tag.toLowerCase())) { kept.push(tag); keys.add(tag.toLowerCase()); }
  for (const other of Object.values(t.aisles)) {
    if (other.uid === aisle.uid || other.chain_uid !== aisle.chain_uid || other.store_uid !== aisle.store_uid) continue;
    if ((other.tags ?? []).some((x) => keys.has(x.toLowerCase()))) t.aisles[other.uid] = { ...other, tags: (other.tags ?? []).filter((x) => !keys.has(x.toLowerCase())) };
  }
  return { ...aisle, tags: kept };
}

/** The stores side of applyOne, as fooddex.stores and the sync handlers (#258). */
function applyStores(t: Tables, a: Action, uid: string, ref: (u: string | null | undefined) => string | null, aliases: Record<string, string>): void {
  const sameName = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase();
  switch (a.type) {
    case 'chain.create': {
      const d = a.data as ActionData['chain.create'];
      if (t.chains[uid]) return;
      const known = Object.values(t.chains).find((c) => sameName(c.name, d.name));
      if (known) aliases[uid] = known.uid;
      else t.chains[uid] = { uid, name: d.name, colour: d.colour ?? 'mint', builtin_key: null, kind: 'supermarket', website: null };
      return;
    }
    case 'chain.update':
      if (t.chains[uid]) t.chains[uid] = setFields(t.chains[uid], a.data);
      return;
    case 'chain.delete':
      removeRow(t, 'chains', uid);
      return;
    case 'store.create': {
      const d = a.data as ActionData['store.create'];
      if (t.stores[uid]) return;
      t.stores[uid] = {
        uid, name: d.name, chain_uid: ref(d.chain_uid), own_aisles: false,
        latitude: d.latitude ?? null, longitude: d.longitude ?? null, address: null,
      };
      return;
    }
    case 'store.update':
      if (t.stores[uid]) t.stores[uid] = setFields(t.stores[uid], a.data);
      return;
    case 'store.delete':
      removeRow(t, 'stores', uid);
      return;
    case 'store.customise': {
      const d = a.data as ActionData['store.customise'];
      const st = t.stores[uid];
      if (!st || st.own_aisles || !st.chain_uid) return;
      const from = Object.values(t.aisles).filter((x) => x.chain_uid === st.chain_uid).sort((x, y) => x.position - y.position || (x.id ?? 1e12) - (y.id ?? 1e12));
      from.forEach((x, i) => {
        const u = d.aisle_uids[i];
        if (u) t.aisles[u] = { uid: u, chain_uid: null, store_uid: uid, name: x.name, position: x.position, categories: [...x.categories], tags: [...(x.tags ?? [])], item_order: [...(x.item_order ?? [])] };
      });
      t.stores[uid] = { ...st, own_aisles: true };
      return;
    }
    case 'store.inherit': {
      const st = t.stores[uid];
      if (!st || !st.chain_uid) return;
      for (const x of Object.values(t.aisles)) if (x.store_uid === uid) removeRow(t, 'aisles', x.uid);
      t.stores[uid] = { ...st, own_aisles: false };
      return;
    }
    case 'aisle.create': {
      const d = a.data as ActionData['aisle.create'];
      if (t.aisles[uid]) return;
      const chain = ref(d.chain_uid);
      const store = ref(d.store_uid);
      if ((chain && !t.chains[chain]) || (store && !t.stores[store]) || !chain === !store) return;
      const last = Math.max(-1, ...Object.values(t.aisles).filter((x) => x.chain_uid === chain && x.store_uid === store).map((x) => x.position));
      const made = takeCategories(t, { uid, chain_uid: chain, store_uid: store, name: d.name, position: last + 1, categories: [], tags: [] }, d.categories ?? []);
      t.aisles[uid] = takeTags(t, made, d.tags ?? []);
      return;
    }
    case 'aisle.update': {
      const d = a.data as ActionData['aisle.update'];
      const x = t.aisles[uid];
      if (!x) return;
      let next = d.name !== undefined ? { ...x, name: d.name } : x;
      if (d.categories !== undefined) next = takeCategories(t, next, d.categories);
      if (d.tags !== undefined) next = takeTags(t, next, d.tags);
      if (d.item_order !== undefined) next = { ...next, item_order: [...new Set(d.item_order.map(itemKey).filter(Boolean))] };
      t.aisles[uid] = next;
      return;
    }
    case 'aisle.delete':
      removeRow(t, 'aisles', uid);
      return;
    case 'aisle.order': {
      const d = a.data as ActionData['aisle.order'];
      d.aisle_uids.map((u) => ref(u)).filter((u): u is string => !!u && !!t.aisles[u]).forEach((u, pos) => {
        t.aisles[u] = { ...t.aisles[u], position: pos };
      });
      return;
    }
    case 'placement.set': {
      const d = a.data as ActionData['placement.set'];
      if (t.placements[uid]) {
        t.placements[uid] = { ...t.placements[uid], aisle_name: d.aisle_name };
        return;
      }
      const chain = ref(d.chain_uid);
      const store = ref(d.store_uid);
      const key = itemKey(d.item);
      const known = Object.values(t.placements).find((p) => p.chain_uid === chain && p.store_uid === store && p.item === key);
      if (known) {
        t.placements[known.uid] = { ...known, aisle_name: d.aisle_name };
        aliases[uid] = known.uid;
      } else {
        t.placements[uid] = { uid, chain_uid: chain, store_uid: store, item: key, aisle_name: d.aisle_name };
      }
      return;
    }
    case 'placement.delete':
      removeRow(t, 'placements', uid);
      return;
    case 'brand.create': {
      const d = a.data as ActionData['brand.create'];
      if (t.brands[uid]) return;
      const known = Object.values(t.brands).find((b) => sameName(b.name, d.name));
      if (known) aliases[uid] = known.uid;
      else t.brands[uid] = { uid, name: d.name, off_tag: d.off_tag ?? null, builtin_key: null };
      return;
    }
    case 'brand.update': {
      const d = a.data as ActionData['brand.update'];
      const b = t.brands[uid];
      if (!b) return;
      if (d.name !== undefined) t.brands[uid] = { ...b, name: d.name };
      if (d.chain_uids !== undefined) {
        const want = new Set(d.chain_uids.map((c) => ref(c)).filter((c): c is string => !!c));
        for (const r of Object.values(t.rules)) {
          if (r.brand_uid !== uid || r.kind !== 'only') continue;
          if (!r.store_uid && r.chain_uid && !want.has(r.chain_uid)) removeRow(t, 'rules', r.uid);
          else if (r.chain_uid) want.delete(r.chain_uid);
        }
        for (const c of want) {
          const ru = `${uid}:only:${c}`;
          t.rules[ru] = { uid: ru, chain_uid: c, store_uid: null, kind: 'only', brand_uid: uid, product_uid: null, type_uid: null, item: null, off_tag: null };
        }
      }
      return;
    }
    case 'brand.delete':
      removeRow(t, 'brands', uid);
      return;
    case 'price.add': {
      const d = a.data as ActionData['price.add'];
      const product = ref(d.product_uid);
      if (t.prices[uid] || !product || !t.products[product]) return;
      const store = ref(d.store_uid);
      // A branch's price is its chain's too, as fooddex.api.prices.new_price.
      const chain = store ? (t.stores[store]?.chain_uid ?? null) : ref(d.chain_uid);
      t.prices[uid] = {
        uid, product_uid: product, store_uid: store, chain_uid: chain, amount_cents: d.amount_cents, currency: 'CHF',
        seen_on: d.seen_on ?? a.at.slice(0, 10), discounted: d.discounted ?? false, source: d.source ?? 'manual',
      };
      return;
    }
    case 'price.delete':
      removeRow(t, 'prices', uid);
      return;
    case 'reminder.dismiss': {
      // As fooddex.reminders.dismiss: the member's row for this key, made when there is none, open again if resolved.
      const d = a.data as ActionData['reminder.dismiss'];
      if (d.user_id == null) return;
      const row = Object.values(t.reminders).find((r) => r.user_id === d.user_id && r.key === d.key);
      const base = row && !row.resolved_at ? row : {
        uid: row?.uid ?? uid, user_id: d.user_id, key: d.key, kind: d.kind, title: d.title, detail: d.detail ?? {},
        created_at: a.at, notified_at: null, dismissed_at: null, resolved_at: null,
      };
      t.reminders[base.uid] = { ...base, dismissed_at: base.dismissed_at ?? a.at };
      return;
    }
    case 'card.create': {
      const d = a.data as ActionData['card.create'];
      if (t.cards[uid]) return;
      const chain = ref(d.chain_uid);
      t.cards[uid] = {
        uid, user_id: d.user_id ?? null, name: d.name, number: d.number.trim(), format: d.format ?? 'code128',
        chain_uid: chain && t.chains[chain] ? chain : null, shared: d.shared ?? false, created_at: a.at,
      };
      return;
    }
    case 'card.update': {
      const d = a.data as ActionData['card.update'];
      const c = t.cards[uid];
      if (!c) return;
      const next = { ...c };
      if (d.name != null) next.name = d.name;
      if (d.number != null) next.number = d.number.trim();
      if (d.format != null) next.format = d.format;
      if (d.shared != null) next.shared = d.shared;
      if ('chain_uid' in d) next.chain_uid = ref(d.chain_uid);
      t.cards[uid] = next;
      return;
    }
    case 'card.delete':
      removeRow(t, 'cards', uid);
      return;
    case 'reminder.settings': {
      const d = a.data as ActionData['reminder.settings'];
      if (d.user_id == null) return;
      const mine = Object.values(t.reminder_settings).find((r) => r.user_id === d.user_id)
        ?? { uid, user_id: d.user_id, kinds: [...REMINDER_KINDS], expiring_days: 2, quiet_from: null, quiet_until: null, digest_at: null };
      const next = { ...mine };
      if (d.kinds) next.kinds = REMINDER_KINDS.filter((k) => d.kinds!.includes(k));
      if (d.expiring_days != null) next.expiring_days = d.expiring_days;
      if ('quiet_from' in d) next.quiet_from = d.quiet_from ?? null;
      if ('quiet_until' in d) next.quiet_until = d.quiet_until ?? null;
      if ('digest_at' in d) next.digest_at = d.digest_at ?? null;
      t.reminder_settings[mine.uid] = next;
      return;
    }
    case 'list.stores': {
      const d = a.data as ActionData['list.stores'];
      const l = t.lists[uid];
      if (l) t.lists[uid] = { ...l, store_uids: [...new Set(d.store_uids.map((u) => ref(u)).filter((u): u is string => !!u && !!t.stores[u]))] };
      return;
    }
  }
}
