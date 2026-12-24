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
  reason: 'manual' | 'used_up' | 'restock' | 'repeat';
  created_at?: string;
  // Optional: rows pulled from a server without item types lack them.
  type_uid?: string | null;
  form?: string | null;
  labels?: string[];
  amount?: number | null;
  unit?: string | null;
};
export type ChainRow = Base & { name: string; colour: string; builtin_key?: string | null; kind?: string; website?: string | null; new_layout?: boolean };
export type StoreRow = Base & {
  chain_uid: string | null;
  name: string;
  own_aisles: boolean;
  latitude: number | null;
  longitude: number | null;
  address?: string | null;
};
export type AisleRow = Base & { chain_uid: string | null; store_uid: string | null; name: string; position: number; categories: string[]; tags?: string[]; item_order?: string[] };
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
  min_fill?: number;
  auto_list?: boolean;
  list_uid: string | null;
  source: string;
  type_uid?: string | null;
  package_amount?: number | null;
  package_unit?: string | null;
  pack_count?: number | null;
  off_categories?: string[];
  labels?: string[];
  allergens?: string[];
  traces?: string[];
  nutrition?: Record<string, number>;
  nutriscore?: string | null;
  nova?: number | null;
  storage?: string | null;
  opened_days?: number | null;
  form?: string | null;
  brand_uid?: string | null;
  sold_anywhere?: boolean;
  favourite?: boolean;
  off_data?: Record<string, unknown> | null;
};
/**
 * A product the household has had (fooddex.models.ProductHistory), one per product, apart from stock.
 * `never_buy` is one flag for the household; `never_buy_by_name` comes along because members are not synced.
 */
export type HistoryRow = Base & {
  product_uid: string;
  first_seen_at: string | null;
  last_added_at: string | null;
  times_added: number;
  last_bought_at: string | null;
  never_buy: boolean;
  never_buy_by: number | null;
  never_buy_by_name?: string | null;
  never_buy_at: string | null;
};
/** One member's own rating and taste note on a product (fooddex.models.ProductRating). */
export type RatingRow = Base & {
  history_uid: string;
  user_id: number;
  user_name?: string | null;
  stars: number | null;
  note: string | null;
  updated_at: string | null;
};
/** A price the household saw (fooddex.models.Price): at a branch (its chain too), a chain, or no known store. */
export type PriceRow = Base & {
  product_uid: string;
  store_uid: string | null;
  chain_uid: string | null;
  amount_cents: number;
  currency: string;
  seen_on: string;
  discounted: boolean;
  source: 'manual' | 'receipt';
};
/** One member's reminder (fooddex.models.Reminder), by `key`; the phone needs its dismissals (#260). */
export type ReminderRow = Base & {
  user_id: number;
  key: string;
  kind: 'expired' | 'expiring' | 'out' | 'low' | 'check';
  title: string;
  detail: Record<string, unknown>;
  created_at: string | null;
  notified_at: string | null;
  dismissed_at: string | null;
  resolved_at: string | null;
};
/** One member's reminder switches (fooddex.models.ReminderSettings); no row is everything on. */
export type ReminderSettingsRow = Base & {
  user_id: number;
  kinds: string[];
  expiring_days: number;
  quiet_from: string | null;
  quiet_until: string | null;
  digest_at: string | null;
  last_digest_at?: string | null;
};
/** A store card (fooddex.models.LoyaltyCard, #261); the phone gets only the member's own and shared ones. */
export type CardRow = Base & {
  user_id: number | null;
  name: string;
  chain_uid: string | null;
  number: string;
  format: 'ean13' | 'code128' | 'qr';
  shared: boolean;
  created_at?: string;
};
/** A brand on the pack (fooddex.models.Brand). Where it is sold is in its rules. */
export type BrandRow = Base & { name: string; off_tag: string | null; builtin_key: string | null };
/**
 * Where something is (not) sold (fooddex.models.StoreRule): one chain or one branch, one subject
 * (brand, product, type, item name or Open Food Facts category), kind only | never | out_today.
 */
export type RuleRow = Base & {
  chain_uid: string | null;
  store_uid: string | null;
  kind: 'only' | 'never' | 'out_today';
  brand_uid: string | null;
  product_uid: string | null;
  type_uid: string | null;
  item: string | null;
  off_tag: string | null;
  created_at?: string;
};
/** A generic item (fooddex.models.ItemType). */
export type TypeRow = Base & {
  key: string | null;
  name_de: string;
  name_en: string;
  category: string;
  subcategory?: string | null;
  icon: string | null;
  colour: string | null;
  off_tags: string[];
  tags?: string[];
  catalog_tags?: { key: string; en: string; de: string }[];
  aliases?: string[];
  own_aliases?: string[];
  form: string | null;
  min_stock: number;
  min_fill?: number;
  repeat_every?: number;
  repeat_unit?: 'day' | 'week' | 'month';
  repeat_next?: string | null;
  auto_list: boolean;
  list_uid: string | null;
  preferred_product_uid: string | null;
  hidden: boolean;
  favourite?: boolean;
  unit?: string | null;
  opened_days?: number | null;
};
/** A category (fooddex.models.Category); other rows name it by `key`. */
export type CategoryRow = Base & {
  key: string;
  /** The category's key, on a sub-category. */
  parent?: string | null;
  name_de: string;
  name_en: string;
  icon: string | null;
  colour: string | null;
  position: number;
  starter: boolean;
  hidden: boolean;
  customised?: boolean;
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
  package_amount?: number | null;
  package_unit?: string | null;
  fill_percent?: number | null;
};

export type Tables = {
  lists: Record<string, ListRow>;
  entries: Record<string, EntryRow>;
  chains: Record<string, ChainRow>;
  stores: Record<string, StoreRow>;
  aisles: Record<string, AisleRow>;
  placements: Record<string, PlacementRow>;
  products: Record<string, ProductRow>;
  history: Record<string, HistoryRow>;
  ratings: Record<string, RatingRow>;
  prices: Record<string, PriceRow>;
  reminders: Record<string, ReminderRow>;
  reminder_settings: Record<string, ReminderSettingsRow>;
  cards: Record<string, CardRow>;
  places: Record<string, PlaceRow>;
  stock: Record<string, StockRow>;
  types: Record<string, TypeRow>;
  brands: Record<string, BrandRow>;
  rules: Record<string, RuleRow>;
  categories: Record<string, CategoryRow>;
};
export type TableName = keyof Tables;
export const tableNames: TableName[] = ['lists', 'entries', 'chains', 'stores', 'aisles', 'placements', 'products', 'history', 'ratings', 'prices', 'reminders', 'reminder_settings', 'cards', 'places', 'stock', 'types', 'brands', 'rules', 'categories'];

export function emptyTables(): Tables {
  return { lists: {}, entries: {}, chains: {}, stores: {}, aisles: {}, placements: {}, products: {}, history: {}, ratings: {}, prices: {}, reminders: {}, reminder_settings: {}, cards: {}, places: {}, stock: {}, types: {}, brands: {}, rules: {}, categories: {} };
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
  { table: 'history', column: 'product_uid', target: 'products', cascade: true },
  { table: 'ratings', column: 'history_uid', target: 'history', cascade: true },
  { table: 'prices', column: 'product_uid', target: 'products', cascade: true },
  { table: 'prices', column: 'store_uid', target: 'stores', cascade: false },
  { table: 'prices', column: 'chain_uid', target: 'chains', cascade: false },
  { table: 'cards', column: 'chain_uid', target: 'chains', cascade: false },
  { table: 'stock', column: 'place_uid', target: 'places', cascade: true },
  { table: 'entries', column: 'type_uid', target: 'types', cascade: false },
  { table: 'products', column: 'type_uid', target: 'types', cascade: false },
  { table: 'types', column: 'list_uid', target: 'lists', cascade: false },
  { table: 'types', column: 'preferred_product_uid', target: 'products', cascade: false },
  { table: 'products', column: 'brand_uid', target: 'brands', cascade: false },
  { table: 'rules', column: 'chain_uid', target: 'chains', cascade: true },
  { table: 'rules', column: 'store_uid', target: 'stores', cascade: true },
  { table: 'rules', column: 'brand_uid', target: 'brands', cascade: true },
  { table: 'rules', column: 'product_uid', target: 'products', cascade: true },
  { table: 'rules', column: 'type_uid', target: 'types', cascade: true },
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
