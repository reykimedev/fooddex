import { removeRow, type EntryRow, type ProductRow, type StockRow, type Tables } from './rows.ts';

/** The changes a phone can make offline, with the data each one carries (see backend/fooddex/api/sync.py). */
export type ActionData = {
  'list.create': { name: string };
  'list.update': { name?: string; auto_store?: boolean };
  'list.delete': Record<string, never>;
  'list.clear_done': { entry_uids: string[] };
  'entry.create': { list_uid: string; name: string; note?: string; category?: string; product_uid?: string | null; chain_uid?: string | null };
  'entry.update': { name?: string; note?: string; category?: string; done?: boolean; chain_uid?: string | null };
  'entry.delete': Record<string, never>;
  'product.create': {
    name: string;
    barcode?: string | null;
    brand?: string | null;
    category?: string;
    icon?: string | null;
    colour?: string | null;
    min_stock?: number;
    auto_list?: boolean;
    list_uid?: string | null;
  };
  'product.update': {
    name?: string;
    category?: string;
    icon?: string | null;
    colour?: string | null;
    min_stock?: number;
    auto_list?: boolean;
    list_uid?: string | null;
  };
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
  'stock.add': { product_uid: string; place_uid: string; quantity?: number; unit?: string; expires_on?: string | null };
  'stock.use': { amount?: number; entry_uid?: string | null };
  'stock.move': { place_uid: string };
};
export type ActionType = keyof ActionData;

export type Action<T extends ActionType = ActionType> = {
  /** Made once on the phone; the server applies each id only once. */
  id: string;
  type: T;
  /** The row the action is about (for a create: the new row's uid). */
  uid: string;
  data: ActionData[T];
  /** Phone time, for the "waiting" list only. Never used to settle a conflict. */
  at: string;
};

export type ActionResult = {
  id: string;
  uid: string;
  status: 'applied' | 'merged' | 'skipped' | 'rejected';
  into?: string;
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

/**
 * Applies a queued action to the phone's copy the way the server will, so the screen updates at once.
 * The server's answer wins at the next pull. Mutates `t`; `aliases` collects local merges.
 */
export function applyLocal(t: Tables, a: Action, aliases: Record<string, string>): void {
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
      const dup = Object.values(t.entries).find(
        (e) => e.list_uid === listUid && !e.done && (productUid ? e.product_uid === productUid : e.name.toLowerCase() === d.name.toLowerCase()),
      );
      if (dup) {
        if (d.note && !dup.note.includes(d.note)) t.entries[dup.uid] = { ...dup, note: dup.note ? `${dup.note}; ${d.note}` : d.note };
        aliases[uid] = dup.uid;
        return;
      }
      t.entries[uid] = {
        uid,
        list_uid: listUid,
        product_uid: productUid,
        chain_uid: ref(d.chain_uid),
        name: d.name,
        note: d.note ?? '',
        category: d.category ?? 'Other',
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
      t.entries[uid] = setFields(e, d) as EntryRow;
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
      t.products[uid] = {
        uid,
        name: d.name,
        barcode: d.barcode ?? null,
        brand: d.brand ?? null,
        category: d.category ?? 'Other',
        icon: d.icon ?? null,
        colour: d.colour ?? null,
        min_stock: d.min_stock ?? 0,
        auto_list: d.auto_list ?? true,
        list_uid: ref(d.list_uid),
        source: 'manual',
      };
      return;
    }
    case 'product.update': {
      const p = t.products[uid];
      if (!p) return;
      const d = { ...(a.data as ActionData['product.update']) };
      if ('list_uid' in d) d.list_uid = ref(d.list_uid);
      t.products[uid] = setFields(p, d) as ProductRow;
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
      const batch = Object.values(t.stock).find(
        (s) => s.product_uid === productUid && s.place_uid === placeUid && s.unit === unit && s.expires_on === expires,
      );
      if (batch) {
        t.stock[batch.uid] = { ...batch, quantity: batch.quantity + (d.quantity ?? 1) };
        aliases[uid] = batch.uid;
        return;
      }
      t.stock[uid] = { uid, product_uid: productUid, place_uid: placeUid, quantity: d.quantity ?? 1, unit, expires_on: expires, opened_on: null };
      return;
    }
    case 'stock.use': {
      const d = a.data as ActionData['stock.use'];
      const item = t.stock[uid];
      if (!item) return;
      const left = Math.round((item.quantity - Math.min(d.amount ?? 1, item.quantity)) * 1000) / 1000;
      if (left <= 0) delete t.stock[uid];
      else t.stock[uid] = { ...item, quantity: left } as StockRow;
      const product = t.products[item.product_uid];
      if (!product || !d.entry_uid || product.auto_list === false) return;
      const total = inStock(t, product.uid);
      const reason = total <= 0 ? 'used_up' : product.min_stock && total <= product.min_stock ? 'restock' : null;
      const listUid = restockList(t, product);
      if (!reason || !listUid) return;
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
          done: false,
          reason,
        };
      }
      return;
    }
    case 'stock.move': {
      const d = a.data as ActionData['stock.move'];
      const item = t.stock[uid];
      const placeUid = ref(d.place_uid);
      if (item && placeUid && t.places[placeUid]) t.stock[uid] = { ...item, place_uid: placeUid };
      return;
    }
  }
}
