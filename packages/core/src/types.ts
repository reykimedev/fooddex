import { z } from 'zod';

export const colourNames = ['mint', 'lilac', 'butter', 'sky', 'rose', 'aqua', 'red', 'pink', 'lime', 'brown', 'blue', 'violet', 'olive', 'green', 'grey'] as const;
/** One from a newer server, which this app does not know yet, shows as grey. */
export const Colour = z.enum(colourNames).catch('grey');
export type Colour = z.infer<typeof Colour>;

export const Place = z.object({
  id: z.number(),
  name: z.string(),
  kind: z.enum(['place', 'box']),
  parent_id: z.number().nullable(),
  icon: z.string(),
  colour: Colour,
  label_code: z.string().nullable(),
  check_every_days: z.number().nullable(),
  last_checked_at: z.string().nullable(),
  position: z.number(),
  item_count: z.number(),
  use_soon_count: z.number(),
});
export type Place = z.infer<typeof Place>;

export const Product = z.object({
  id: z.number(),
  name: z.string(),
  barcode: z.string().nullable(),
  brand: z.string().nullable(),
  category: z.string(),
  icon: z.string().nullable(),
  colour: Colour.nullable(),
  image_url: z.string().nullable(),
  min_stock: z.number(),
  /** Restock when the open one is down to this percent of a package (#92); 0: off. */
  min_fill: z.number().default(0),
  list_id: z.number().nullable(),
  auto_list: z.boolean(),
  source: z.string(),
  in_stock: z.number(),
  // Item type and Open Food Facts details (all editable). Defaults keep older servers readable.
  type_id: z.number().nullable().default(null),
  type_name_de: z.string().nullable().default(null),
  type_name_en: z.string().nullable().default(null),
  package_amount: z.number().nullable().default(null),
  package_unit: z.string().nullable().default(null),
  // Pieces in one pack (a 6-pack: 6); null: sold one by one.
  pack_count: z.number().nullable().default(null),
  off_categories: z.array(z.string()).default([]),
  labels: z.array(z.string()).default([]),
  allergens: z.array(z.string()).default([]),
  traces: z.array(z.string()).default([]),
  nutrition: z.record(z.string(), z.number()).default({}),
  nutriscore: z.string().nullable().default(null),
  nova: z.number().nullable().default(null),
  storage: z.string().nullable().default(null),
  // Days an opened package keeps (its own rule), and what the storage text suggests.
  opened_days: z.number().nullable().default(null),
  opened_days_suggested: z.number().nullable().default(null),
  form: z.string().nullable().default(null),
  // Its brand, and whether it is sold anywhere whatever its brand's store rules say.
  brand_id: z.number().nullable().default(null),
  sold_anywhere: z.boolean().default(false),
  // Starred by the household: on Home and offered on the shopping list.
  favourite: z.boolean().default(false),
  // Read-only Open Food Facts details (ingredients, all brands, photos, Eco-Score). Empty on hand-made products.
  details: z.lazy(() => OffDetails).default(() => OffDetails.parse({})),
});
export type Product = z.infer<typeof Product>;

export const StockItem = z.object({
  id: z.number(),
  product_id: z.number(),
  product_name: z.string(),
  icon: z.string().nullable(),
  category: z.string(),
  place_id: z.number(),
  place_name: z.string(),
  quantity: z.number(),
  unit: z.string(),
  expires_on: z.string().nullable(),
  days_left: z.number().nullable(),
  opened_on: z.string().nullable(),
  // Opened: the day it must be used by from its rule (days_left already counts it).
  opened_use_by: z.string().nullable().default(null),
  colour: Colour.nullable().optional(),
  // One package's size ("500 g") and how full the open one is (0-100, null = full).
  package_amount: z.number().nullable().default(null),
  package_unit: z.string().nullable().default(null),
  fill_percent: z.number().nullable().default(null),
});
export type StockItem = z.infer<typeof StockItem>;

export const ListEntry = z.object({
  id: z.number(),
  list_id: z.number(),
  product_id: z.number().nullable(),
  name: z.string(),
  note: z.string(),
  category: z.string(),
  done: z.boolean(),
  reason: z.enum(['manual', 'used_up', 'restock', 'repeat']),
  chain_id: z.number().nullable(),
  chain_name: z.string().nullable(),
  // The generic item ("Milk"); product_id is then the optional exact one, null meaning any.
  type_id: z.number().nullable().default(null),
  product_name: z.string().nullable().default(null),
  form: z.string().nullable().default(null),
  labels: z.array(z.string()).default([]),
  amount: z.number().nullable().default(null),
  unit: z.string().nullable().default(null),
  // The linked product's package size, so the list says which pack.
  package_amount: z.number().nullable().default(null),
  package_unit: z.string().nullable().default(null),
});
export type ListEntry = z.infer<typeof ListEntry>;

export const Store = z.object({
  id: z.number(),
  chain_id: z.number().nullable(),
  chain_name: z.string().nullable(),
  name: z.string(),
  label: z.string(),
  own_aisles: z.boolean(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  address: z.string().nullable().optional(),
});
export type Store = z.infer<typeof Store>;

export const Aisle = z.object({
  id: z.number(),
  chain_id: z.number().nullable(),
  store_id: z.number().nullable(),
  name: z.string(),
  position: z.number(),
  categories: z.array(z.string()),
  /** The household's item tags found in this section ("BBQ"); a server from before has none. */
  tags: z.array(z.string()).default([]),
  /** Item names (itemKey) in the order they are walked past; the others come after them. */
  item_order: z.array(z.string()).default([]),
});
export type Aisle = z.infer<typeof Aisle>;

export const Placement = z.object({
  id: z.number(),
  chain_id: z.number().nullable(),
  store_id: z.number().nullable(),
  item: z.string(),
  aisle_name: z.string(),
});
export type Placement = z.infer<typeof Placement>;

export const ChainKind = z.enum(['supermarket', 'discounter', 'convenience', 'department', 'drugstore', 'diy', 'online', 'specialty']);
export type ChainKind = z.infer<typeof ChainKind>;
export const Chain = z.object({
  id: z.number(),
  name: z.string(),
  colour: Colour,
  stores: z.array(Store),
  // Set on the chains Fooddex ships (Migros, Coop, ...); null on the household's own.
  builtin_key: z.string().nullable().default(null),
  kind: ChainKind.catch('supermarket').default('supermarket'),
  // Its shop on the web; {q} is replaced by the item.
  website: z.string().nullable().default(null),
  /** Fooddex ships newer sections for this chain; the household changed its own, so they are offered. */
  new_layout: z.boolean().default(false),
});
export type Chain = z.infer<typeof Chain>;

export const StoreDetail = Store.extend({
  aisles: z.array(Aisle),
  aisles_from: z.enum(['chain', 'store']),
  placements: z.array(Placement),
  chain_placements: z.array(Placement),
});
export type StoreDetail = z.infer<typeof StoreDetail>;

export const ShoppingList = z.object({
  id: z.number(),
  name: z.string(),
  position: z.number(),
  auto_store: z.boolean(),
  open_count: z.number(),
});
export type ShoppingList = z.infer<typeof ShoppingList>;

export const ListDetail = ShoppingList.extend({
  store: Store.nullable(),
  stores: z.array(Store),
  groups: z.array(
    z.object({
      title: z.string(),
      aisle_id: z.number().nullable(),
      only_at: z.string().nullable(),
      entries: z.array(ListEntry),
      // Why it is at the end: sold only elsewhere (where), never at this branch, out of stock today.
      away: z.enum(['elsewhere', 'never_here', 'out_today']).nullable().catch(null).default(null),
      where: z.array(z.string()).default([]),
    }),
  ),
});
export type ListDetail = z.infer<typeof ListDetail>;

/** A starred item (kind type) or exact product, with how many are at home and whether one is on a list. */
export const Favourite = z.object({
  kind: z.enum(['type', 'product']),
  id: z.number(),
  name_de: z.string(),
  name_en: z.string(),
  brand: z.string().nullable(),
  category: z.string(),
  icon: z.string().nullable(),
  colour: Colour.nullable(),
  unit: z.string().nullable(),
  in_stock: z.number(),
  on_list: z.boolean(),
});
export type Favourite = z.infer<typeof Favourite>;

export const Overview = z.object({
  item_count: z.number(),
  use_soon: z.array(StockItem),
  low_stock: z.array(Product),
  open_list_entries: z.number(),
  // The same thing open more than once (two open paprika jars), emptiest first, to merge.
  open_twice: z.array(z.array(StockItem)).default([]),
  /** Used up but kept in their place at 0, and whether they are on a list yet. */
  used_up: z.array(StockItem.extend({ on_list: z.boolean() })).default([]),
  /** Starred items and products, by name. */
  favourites: z.array(Favourite).default([]),
});
export type Overview = z.infer<typeof Overview>;

/** `suggest`: the last one of a well-rated product is gone and no rule listed it, so the app offers to (server only). */
export const UseSuggestion = z.object({ product_id: z.number(), stars: z.number() });
export const UseResult = z.object({ left: z.number(), added_to_list: ListEntry.nullable(), suggest: UseSuggestion.nullish() });
export type UseResult = z.infer<typeof UseResult>;

export const MergeResult = z.object({ stock: StockItem, added_to_list: ListEntry.nullable() });
export type MergeResult = z.infer<typeof MergeResult>;

export const ApiErrorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
  }),
});

export const User = z.object({
  id: z.number(),
  username: z.string(),
  display_name: z.string(),
  role: z.enum(['owner', 'member']),
});
export type User = z.infer<typeof User>;

/** The household a member belongs to; one server can hold many. */
export const Household = z.object({ id: z.number(), name: z.string() });
export type Household = z.infer<typeof Household>;

export const SignedIn = z.object({ user: User, token: z.string().nullable() });
export type SignedIn = z.infer<typeof SignedIn>;

/** A browser or phone signed in to your account. */
export const Device = z.object({ id: z.number(), client: z.enum(['web', 'app']), created_at: z.string(), current: z.boolean() });
export type Device = z.infer<typeof Device>;

/** How a product is kept. Frozen and tinned sort into their own aisles (backend fooddex/off.py FORMS). */
export const formNames = ['fresh', 'chilled', 'frozen', 'tinned', 'dried'] as const;
export type Form = (typeof formNames)[number];
export const formCategory: Partial<Record<Form, string>> = { frozen: 'Frozen', tinned: 'Tins' };
// What keeps its own category although its form has one (as fooddex.off.FORM_STAYS).
const formStays: Partial<Record<Form, readonly string[]>> = { tinned: ['Jars', 'Asian', 'Mexican', 'Oriental', 'International'], frozen: ['Ice cream'] };
/** Where a form keeps an item, whatever its category: frozen peas in Frozen. */
export const keptIn = (form: string | null | undefined, category: string): string | undefined =>
  (formStays[(form ?? '') as Form]?.includes(category) ? undefined : formCategory[(form ?? '') as Form]);

/** The labels shown as chips and filters, as Open Food Facts label tags. Other tags are kept, not shown. */
export const shownLabels = {
  'en:organic': 'organic',
  'en:no-lactose': 'lactose_free',
  'en:vegan': 'vegan',
  'en:no-gluten': 'gluten_free',
  'en:made-in-swiss': 'swiss',
  'en:suisse-garantie': 'swiss',
} as const;
/** One tag per chip, for picking a label on a list entry. */
export const labelTags = ['en:organic', 'en:no-lactose', 'en:vegan', 'en:no-gluten', 'en:made-in-swiss'] as const;

/** A generic item: Milk, Mustard, or one of the household's own. Products group under it; list entries name it. */
export const ItemType = z.object({
  id: z.number(),
  /** Stable key of a starter item; null for the household's own. */
  key: z.string().nullable(),
  name_de: z.string(),
  name_en: z.string(),
  category: z.string(),
  /** A sub-category of its category, by key ("Sauces/Pasta sauces"); null: the category itself. */
  subcategory: z.string().nullable().default(null),
  /** Null: the app suggests one from the name (suggestIcon). */
  icon: z.string().nullable(),
  colour: Colour.nullable(),
  off_tags: z.array(z.string()),
  /** The household's own tags to group and filter by ("Raclette", "Cleaning"). */
  tags: z.array(z.string()).default([]),
  /** Starter tags from the catalog, the main one first (Spaghetti: Pasta). Older servers send none. */
  catalog_tags: z.array(z.object({ key: z.string(), en: z.string(), de: z.string() })).default([]),
  /** Other names search finds it by, German and English ("Carolina-Reis", "Hörnli"). */
  aliases: z.array(z.string()).default([]),
  /** More names the household gave it. Older servers send none. */
  own_aliases: z.array(z.string()).default([]),
  form: z.string().nullable(),
  min_stock: z.number(),
  /** Restock when the open one is down to this percent of a package (#92); 0: off. */
  min_fill: z.number().default(0),
  /** Comes back on the list on a schedule (#51): every `repeat_every` days, weeks or months, next on `repeat_next`; 0: off. */
  repeat_every: z.number().default(0),
  repeat_unit: z.enum(['day', 'week', 'month']).default('week'),
  repeat_next: z.string().nullable().default(null),
  auto_list: z.boolean(),
  list_id: z.number().nullable(),
  preferred_product_id: z.number().nullable(),
  hidden: z.boolean(),
  favourite: z.boolean().default(false),
  product_count: z.number(),
  in_stock: z.number(),
  unit: z.string().nullable().default(null),
  /** Days an opened package keeps (milk 4); its products follow unless they have their own. */
  opened_days: z.number().nullable().default(null),
});
export type ItemType = z.infer<typeof ItemType>;
export const ItemTypeDetail = ItemType.extend({ products: z.array(Product) });
export type ItemTypeDetail = z.infer<typeof ItemTypeDetail>;

/** A type's name in the app's language. */
export const typeName = (t: { name_de: string; name_en: string }, locale: string) => (locale.startsWith('de') ? t.name_de : t.name_en);

// Prices: always estimates, never fixed, and different per store.

export const PriceSource = z.enum(['manual', 'receipt']);
export type PriceSource = z.infer<typeof PriceSource>;

/** One price the household saw. */
export const Price = z.object({
  id: z.number(),
  product_id: z.number(),
  store_id: z.number().nullable(),
  chain_id: z.number().nullable(),
  /** In Rappen. */
  amount_cents: z.number(),
  currency: z.string(),
  seen_on: z.string(),
  discounted: z.boolean(),
  source: PriceSource,
});
export type Price = z.infer<typeof Price>;

/** A cached price from Open Prices (Open Food Facts, ODbL). */
export const OpenPrice = z.object({
  id: z.number(),
  amount_cents: z.number(),
  currency: z.string(),
  seen_on: z.string(),
  discounted: z.boolean(),
  shop: z.string().nullable(),
  city: z.string().nullable(),
});
export type OpenPrice = z.infer<typeof OpenPrice>;

/** The usual price at one store or chain. */
export const PriceEstimate = z.object({
  store_id: z.number().nullable(),
  chain_id: z.number().nullable(),
  label: z.string().nullable(),
  amount_cents: z.number(),
  currency: z.string(),
  count: z.number(),
  last_on: z.string(),
  source: z.enum(['own', 'open_prices']),
});
export type PriceEstimate = z.infer<typeof PriceEstimate>;

export const ProductPrices = z.object({
  product_id: z.number(),
  /** Across all stores; null when nothing is known. */
  estimate: z.object({ amount_cents: z.number(), source: z.enum(['own', 'open_prices']) }).nullable(),
  estimates: z.array(PriceEstimate),
  prices: z.array(Price),
  open_prices: z.array(OpenPrice),
  /** Shown whenever Open Prices data is shown (ODbL). */
  attribution: z.string().nullable(),
});
export type ProductPrices = z.infer<typeof ProductPrices>;

export type PriceInput = {
  amount_cents: number;
  store_id?: number | null;
  chain_id?: number | null;
  seen_on?: string;
  discounted?: boolean;
  source?: PriceSource;
};

/** "CHF 1.95" in the app's language (de-CH writes "CHF 1.95" too). */
export function formatPrice(cents: number, currency = 'CHF', locale = 'de-CH'): string {
  const loc = locale.startsWith('de') ? 'de-CH' : 'en-CH';
  return new Intl.NumberFormat(loc, { style: 'currency', currency, minimumFractionDigits: 2 }).format(cents / 100);
}

/** Typed "1.95", "1,95" or "2" as Rappen; null when it is not a price. */
export function parsePrice(text: string): number | null {
  const t = text.trim().replace(/^CHF\s*/i, '').replace(',', '.').replace(/\.[-–]$/, '');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(parseFloat(t) * 100);
  return cents > 0 ? cents : null;
}

/** One of the household's own items, in the starter catalog's format (owner-only export). */
export const CustomTypeExport = z.object({
  key: z.string(),
  en: z.string(),
  de: z.string(),
  category: z.string(),
  icon: z.string().nullable(),
  colour: z.string().nullable(),
  form: z.string().nullable(),
  off_tags: z.array(z.string()),
  seen_off_categories: z.array(z.string()),
  product_count: z.number(),
  times_listed: z.number(),
  hidden: z.boolean(),
});
export type CustomTypeExport = z.infer<typeof CustomTypeExport>;

/** The price range across an item type's products (Milk: about CHF 1.20 to 2.40). */
export const TypePrices = z.object({
  type_id: z.number(),
  min_cents: z.number().nullable(),
  max_cents: z.number().nullable(),
  currency: z.string(),
  preferred_product_id: z.number().nullable(),
  products: z.array(z.object({ product_id: z.number(), name: z.string(), amount_cents: z.number(), source: z.enum(['own', 'open_prices']) })),
});
export type TypePrices = z.infer<typeof TypePrices>;

/** A rough total for a list's open entries at one store (or anywhere). Always an estimate. */
export const ListTotal = z.object({
  list_id: z.number(),
  store_id: z.number().nullable(),
  total_cents: z.number(),
  currency: z.string(),
  priced: z.number(),
  missing: z.number(),
});
export type ListTotal = z.infer<typeof ListTotal>;

// Where items are sold (backend fooddex/availability.py)

export const Brand = z.object({
  id: z.number(),
  name: z.string(),
  off_tag: z.string().nullable(),
  builtin_key: z.string().nullable(),
  /** The chains its products are sold at; empty means anywhere. */
  chain_ids: z.array(z.number()),
});
export type Brand = z.infer<typeof Brand>;

export const RuleKind = z.enum(['only', 'never', 'out_today']);
export type RuleKind = z.infer<typeof RuleKind>;
export const StoreRule = z.object({
  id: z.number(),
  chain_id: z.number().nullable(),
  store_id: z.number().nullable(),
  kind: RuleKind,
  brand_id: z.number().nullable(),
  product_id: z.number().nullable(),
  type_id: z.number().nullable(),
  item: z.string().nullable(),
  off_tag: z.string().nullable(),
  created_at: z.string(),
  /** On a branch's rule list: its own, or followed from its chain. */
  from: z.enum(['store', 'chain']).optional(),
});
export type StoreRule = z.infer<typeof StoreRule>;
export type RuleInput = {
  chain_id?: number | null;
  store_id?: number | null;
  kind: RuleKind;
  brand_id?: number | null;
  product_id?: number | null;
  type_id?: number | null;
  item?: string | null;
  off_tag?: string | null;
};

export const WhereToGet = z.object({
  bought: z.array(z.object({ store_id: z.number(), label: z.string(), last: z.string(), times: z.number() })),
  chains: z.array(z.object({ chain_id: z.number(), name: z.string(), website: z.string().nullable() })),
  seen_at: z.array(z.string()),
});
export type WhereToGet = z.infer<typeof WhereToGet>;

export const OnlyHere = z.object({
  kind: z.enum(['brand', 'product', 'type', 'item', 'entry']),
  id: z.number().nullable(),
  name: z.string(),
  brand: z.string().nullable().optional(),
  rule_id: z.number().nullable(),
  at: z.enum(['chain', 'store']),
});
export type OnlyHere = z.infer<typeof OnlyHere>;

export const AddressResult = z.object({ label: z.string(), latitude: z.number(), longitude: z.number() });
export type AddressResult = z.infer<typeof AddressResult>;

/** A chain's or a product's link to its shop on the web ({q} becomes the item). */
export function shopLink(website: string, item: string): string {
  return website.includes('{q}') ? website.replace('{q}', encodeURIComponent(item)) : website;
}

/**
 * A category items group and sort under: Dairy, Drinks, or one the household made. Products, items, list
 * entries and aisles store its `key` (the English name it was made with), so a rename changes only the names.
 */
const CategoryBase = z.object({
  id: z.number(),
  uid: z.string().optional(),
  key: z.string(),
  name_de: z.string(),
  name_en: z.string(),
  icon: z.string().nullable(),
  colour: Colour.nullable(),
  position: z.number(),
  /** From the starter set: hidden instead of deleted. */
  starter: z.boolean(),
  hidden: z.boolean(),
  item_count: z.number().default(0),
  product_count: z.number().default(0),
  /** The key of the category this is a sub-category of; null for a category. */
  parent: z.string().nullable().default(null),
});
/** A category with its sub-categories: Sauces with Pasta sauces, Dressings, ... Items and aisles can name one. */
export const Category = CategoryBase.extend({ subs: z.array(CategoryBase).default([]) });
export type Category = z.infer<typeof Category>;
export type SubCategory = z.infer<typeof CategoryBase>;

type Named = { key: string; name_de: string; name_en: string };

/** The name a category key shows in the app's language; the key itself when no row has it. */
export function categoryName(categories: readonly (Named & { subs?: readonly Named[] })[], key: string, locale: string): string {
  const c = categories.find((x) => x.key === key) ?? categories.find((x) => key.startsWith(`${x.key}/`))?.subs?.find((x) => x.key === key);
  return c ? typeName(c, locale) : key.split('/').pop()!;
}

/** The key a typed category name stands for ("milchprodukte" is Dairy), as fooddex.categories.find. */
export function categoryKey(categories: readonly { key: string; name_de: string; name_en: string }[], name: string): string {
  const n = name.trim().toLowerCase();
  if (!n) return 'Other';
  const c = categories.find((x) => [x.key, x.name_en, x.name_de].some((v) => v.toLowerCase() === n));
  return c ? c.key : name.trim().slice(0, 60);
}

/** Open Food Facts details of a product that are shown but not edited (fooddex.off.details). */
export const OffDetails = z.object({
  generic_name: z.string().nullable().default(null),
  brands: z.array(z.string()).default([]),
  brand_owner: z.string().nullable().default(null),
  ingredients: z.string().nullable().default(null),
  ingredients_en: z.string().nullable().default(null),
  origins: z.string().nullable().default(null),
  serving_size: z.string().nullable().default(null),
  ecoscore: z.string().nullable().default(null),
  stores: z.string().nullable().default(null),
  image_front: z.string().nullable().default(null),
  image_ingredients: z.string().nullable().default(null),
  image_nutrition: z.string().nullable().default(null),
});
export type OffDetails = z.infer<typeof OffDetails>;

const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
/** Some Open Food Facts texts carry &quot; and the like (Python: html.unescape). */
const unescapeHtml = (v: string) =>
  v.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (entities[e.toLowerCase()] ?? m));

/** The same details from a product's stored off_data, for the offline view (mirrors fooddex.off.details). */
export function offDetails(offData: Record<string, unknown> | null | undefined): OffDetails {
  const d = offData ?? {};
  const text = (limit: number, ...keys: string[]) => {
    for (const k of keys) {
      const v = d[k];
      if (typeof v === 'string' && v.trim()) return unescapeHtml(v).trim().slice(0, limit);
    }
    return null;
  };
  const grade = (text(1, 'ecoscore_grade') ?? '').toLowerCase();
  return {
    generic_name: text(200, 'generic_name_de', 'generic_name'),
    brands: (text(2000, 'brands') ?? '').split(',').map((b) => b.trim()).filter(Boolean),
    brand_owner: text(200, 'brand_owner'),
    ingredients: text(2000, 'ingredients_text_de', 'ingredients_text'),
    ingredients_en: text(2000, 'ingredients_text_en', 'ingredients_text'),
    origins: text(300, 'origins'),
    serving_size: text(60, 'serving_size'),
    ecoscore: ['a', 'b', 'c', 'd', 'e'].includes(grade) ? grade : null,
    stores: text(300, 'stores'),
    image_front: text(500, 'image_front_url'),
    image_ingredients: text(500, 'image_ingredients_url'),
    image_nutrition: text(500, 'image_nutrition_url'),
  };
}
