/**
 * The rows the phone keeps, as `GET /api/sync/pull` sends them: every column, plus `<name>_uid`
 * beside each reference. Rows made offline have no `id` until the server has seen them.
 */

type Base = { uid: string; id?: number | null; rev?: number };

export type ListRow = Base & { name: string; position: number; auto_store: boolean; store_uids: string[] };
export type EntryRow = Base & {
  list_uid: string;
  product_uid: string | null;
  chain_uid: string | null;
  name: string;
  note: string;
  category: string;
  done: boolean;
  reason: 'manual' | 'used_up' | 'restock';
  created_at?: string;
};
export type ChainRow = Base & { name: string; colour: string };
export type StoreRow = Base & {
  chain_uid: string | null;
  name: string;
  own_aisles: boolean;
  latitude: number | null;
  longitude: number | null;
};
export type AisleRow = Base & { chain_uid: string | null; store_uid: string | null; name: string; position: number; categories: string[] };
export type PlacementRow = Base & { chain_uid: string | null; store_uid: string | null; item: string; aisle_name: string };
export type ProductRow = Base & {
  name: string;
  barcode: string | null;
  brand: string | null;
  category: string;
  icon: string | null;
  colour: string | null;
  image_url?: string | null;
  min_stock: number;
  auto_list?: boolean;
  list_uid: string | null;
  source: string;
};
export type PlaceRow = Base & {
  name: string;
  kind: 'place' | 'box';
  parent_uid: string | null;
  icon: string;
  colour: string;
  label_code: string | null;
  check_every_days: number | null;
  last_checked_at: string | null;
  position: number;
};
export type StockRow = Base & {
  product_uid: string;
  place_uid: string;
  quantity: number;
  unit: string;
  expires_on: string | null;
  opened_on: string | null;
  added_at?: string;
};

export type Tables = {
  lists: Record<string, ListRow>;
  entries: Record<string, EntryRow>;
  chains: Record<string, ChainRow>;
  stores: Record<string, StoreRow>;
  aisles: Record<string, AisleRow>;
  placements: Record<string, PlacementRow>;
  products: Record<string, ProductRow>;
  places: Record<string, PlaceRow>;
  stock: Record<string, StockRow>;
};
export type TableName = keyof Tables;
export const tableNames: TableName[] = ['lists', 'entries', 'chains', 'stores', 'aisles', 'placements', 'products', 'places', 'stock'];

export function emptyTables(): Tables {
  return { lists: {}, entries: {}, chains: {}, stores: {}, aisles: {}, placements: {}, products: {}, places: {}, stock: {} };
}

export function cloneTables(t: Tables): Tables {
  const out = emptyTables();
  for (const name of tableNames) out[name] = { ...t[name] } as never;
  return out;
}

/**
 * What a delete takes with it, like the server's foreign keys: CASCADE removes the rows,
 * SET NULL clears the reference. The server sends a tombstone only for the row itself.
 */
const refs: { table: TableName; column: string; target: TableName; cascade: boolean }[] = [
  { table: 'entries', column: 'list_uid', target: 'lists', cascade: true },
  { table: 'entries', column: 'product_uid', target: 'products', cascade: false },
  { table: 'entries', column: 'chain_uid', target: 'chains', cascade: false },
  { table: 'products', column: 'list_uid', target: 'lists', cascade: false },
  { table: 'stores', column: 'chain_uid', target: 'chains', cascade: true },
  { table: 'aisles', column: 'chain_uid', target: 'chains', cascade: true },
  { table: 'aisles', column: 'store_uid', target: 'stores', cascade: true },
  { table: 'placements', column: 'chain_uid', target: 'chains', cascade: true },
  { table: 'placements', column: 'store_uid', target: 'stores', cascade: true },
  { table: 'places', column: 'parent_uid', target: 'places', cascade: true },
  { table: 'stock', column: 'product_uid', target: 'products', cascade: true },
  { table: 'stock', column: 'place_uid', target: 'places', cascade: true },
];

/** Removes a row and what depends on it. Mutates `t`. */
export function removeRow(t: Tables, table: TableName, uid: string): void {
  if (!(uid in t[table])) return;
  delete t[table][uid];
  if (table === 'stores') {
    for (const l of Object.values(t.lists)) {
      if (l.store_uids.includes(uid)) t.lists[l.uid] = { ...l, store_uids: l.store_uids.filter((s) => s !== uid) };
    }
  }
  for (const r of refs) {
    if (r.target !== table) continue;
    const rows = t[r.table] as Record<string, Record<string, unknown>>;
    for (const row of Object.values(rows)) {
      if (row[r.column] !== uid) continue;
      if (r.cascade) removeRow(t, r.table, row.uid as string);
      else rows[row.uid as string] = { ...row, [r.column]: null };
    }
  }
}
