import type { PackageUnit } from './itemMatch.ts';

/**
 * Open Food Facts asked from the phone itself (#239), for when the household server can't be reached but
 * the internet works. The server normally asks (backend/fooddex/off.py); this reads the same answer into
 * what the New product form fills in. Read-only and failing quietly: no answer means typing the name.
 */

/** What the New product form takes from Open Food Facts. */
export type OffDraft = {
  name: string;
  brand: string | null;
  category: string;
  package_amount: number | null;
  package_unit: PackageUnit | null;
  pack_count: number | null;
  labels: string[];
  allergens: string[];
  traces: string[];
  nutrition: Record<string, number>;
  nutriscore: string | null;
  nova: number | null;
  storage: string | null;
  form: string | null;
};

export const OFF_BASE_URL = 'https://world.openfoodfacts.org';
const FIELDS = [
  'product_name', 'product_name_de', 'product_name_en', 'brands', 'quantity', 'product_quantity', 'product_quantity_unit',
  'categories_tags', 'labels_tags', 'allergens_tags', 'traces_tags', 'nutriments', 'nutriscore_grade', 'nova_group',
  'conservation_conditions', 'conservation_conditions_de', 'conservation_conditions_en',
].join(',');

// As off.py: per 100 g or ml, under our own names.
const NUTRIMENTS: Record<string, string> = {
  'energy-kcal_100g': 'energy_kcal',
  fat_100g: 'fat',
  'saturated-fat_100g': 'saturated_fat',
  carbohydrates_100g: 'carbohydrates',
  sugars_100g: 'sugars',
  fiber_100g: 'fiber',
  proteins_100g: 'proteins',
  salt_100g: 'salt',
};
const CATEGORY_TAGS: [string, string][] = [
  ['en:plant-based-milk-alternatives', 'Dairy'], ['en:cheeses', 'Cheese'], ['en:eggs', 'Eggs'], ['en:ice-creams-and-sorbets', 'Ice cream'],
  ['en:frozen-foods', 'Frozen'], ['en:dairies', 'Dairy'], ['en:breads', 'Bread'], ['en:meat-alternatives', 'Meat alternatives'],
  ['en:olives', 'Jars'], ['en:pickles', 'Jars'], ['en:canned-foods', 'Tins'], ['en:fishes', 'Fish'], ['en:seafood', 'Fish'], ['en:meats', 'Meat'],
  ['en:dried-fruits', 'Dried fruit'], ['en:nuts', 'Nuts'], ['en:wines', 'Wine'], ['en:beers', 'Beer'], ['en:alcoholic-beverages', 'Alcohol'], ['en:coffees', 'Coffee'],
  ['en:teas', 'Tea'], ['en:waters', 'Water'], ['en:fruit-juices', 'Juice'], ['en:beverages', 'Drinks'], ['en:breakfast-cereals', 'Cereals'], ['en:honeys', 'Honey'], ['en:jams', 'Jam'], ['en:spreads', 'Spreads'],
  ['en:crisps', 'Savoury snacks'], ['en:crackers', 'Savoury snacks'], ['en:salty-snacks', 'Savoury snacks'], ['en:chocolates', 'Chocolate'], ['en:sweet-snacks', 'Sweets'],
  ['en:confectioneries', 'Sweets'], ['en:snacks', 'Savoury snacks'], ['en:pastas', 'Pasta'], ['en:rices', 'Rice'],
  ['en:cereal-grains', 'Grains'], ['en:pulses', 'Pulses'], ['en:soups', 'Soups'], ['en:broths', 'Stock'],
  ['en:vinegars', 'Vinegar'], ['en:vegetable-oils', 'Oil'], ['en:spices', 'Spices'], ['en:mustards', 'Condiments'], ['en:ketchup', 'Condiments'], ['en:mayonnaises', 'Condiments'],
  ['en:sauces', 'Sauces'],
  ['en:condiments', 'Sauces'], ['en:flours', 'Baking'], ['en:sugars', 'Baking'], ['en:meals', 'Ready meals'],
  ['en:fruits', 'Fruit'], ['en:vegetables', 'Vegetables'], ['en:breakfasts', 'Cereals'],
];
const FORMS: [string, string[]][] = [
  ['frozen', ['en:frozen-foods']],
  ['tinned', ['en:canned-foods', 'en:semi-preserved-foods']],
  ['dried', ['en:dried-products']],
  ['chilled', ['en:refrigerated-foods']],
  ['fresh', ['en:fresh-foods']],
];
// The units the form offers; the rest are turned into one of them.
const UNITS: Record<string, [number, PackageUnit]> = {
  g: [1, 'g'], kg: [1, 'kg'], mg: [0.001, 'g'], ml: [1, 'ml'], cl: [10, 'ml'], dl: [100, 'ml'], l: [1, 'l'],
};
const MULTIPACK = /^\s*(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(kg|mg|g|ml|cl|dl|l)\s*$/;
const SIMPLE = /^\s*(\d+(?:[.,]\d+)?)\s*(kg|mg|g|ml|cl|dl|l)\s*$/;

const num = (s: string) => Number(s.replace(',', '.'));
const tags = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : []);
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
function size(amount: number, unit: string): [number, PackageUnit] | null {
  const u = UNITS[unit];
  return u && amount > 0 ? [Math.round(amount * u[0] * 1000) / 1000, u[1]] : null;
}

/** Our fields from an Open Food Facts product, as off.parse does. null without a name. */
export function offDraft(p: Record<string, unknown>): OffDraft | null {
  let name = text(p.product_name_de) ?? text(p.product_name) ?? text(p.product_name_en);
  if (!name) return null;
  const quantity = text(p.quantity);
  if (quantity) name = `${name} ${quantity}`;
  const cats = tags(p.categories_tags);
  const q = (quantity ?? '').toLowerCase();
  const multi = q.match(MULTIPACK);
  let pack: [number, PackageUnit] | null = null;
  if (multi) pack = size(num(multi[2]), multi[3]);
  else {
    const amount = p.product_quantity == null || p.product_quantity === '' ? NaN : num(String(p.product_quantity));
    pack = Number.isFinite(amount) ? size(amount, String(p.product_quantity_unit ?? '').toLowerCase()) : null;
    const simple = q.match(SIMPLE);
    if (!pack && simple) pack = size(num(simple[1]), simple[2]);
  }
  const count = multi ? Number(multi[1]) : null;
  const nutriments = p.nutriments && typeof p.nutriments === 'object' ? (p.nutriments as Record<string, unknown>) : {};
  const nutrition: Record<string, number> = {};
  for (const [theirs, ours] of Object.entries(NUTRIMENTS)) {
    const v = nutriments[theirs];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) nutrition[ours] = Math.round(v * 100) / 100;
  }
  const grade = String(p.nutriscore_grade ?? '').toLowerCase();
  const nova = p.nova_group;
  const storage = text(p.conservation_conditions_de) ?? text(p.conservation_conditions) ?? text(p.conservation_conditions_en);
  return {
    name: name.slice(0, 160),
    brand: (text(p.brands)?.split(',')[0].trim() || null)?.slice(0, 120) ?? null,
    category: CATEGORY_TAGS.find(([tag]) => cats.includes(tag))?.[1] ?? 'Other',
    package_amount: pack?.[0] ?? null,
    package_unit: pack?.[1] ?? null,
    pack_count: count && count > 1 && count <= 1000 ? count : null,
    labels: tags(p.labels_tags),
    allergens: tags(p.allergens_tags),
    traces: tags(p.traces_tags),
    nutrition,
    nutriscore: ['a', 'b', 'c', 'd', 'e'].includes(grade) ? grade : null,
    nova: typeof nova === 'number' && nova >= 1 && nova <= 4 ? Math.trunc(nova) : null,
    storage: storage ? storage.slice(0, 1000) : null,
    form: FORMS.find(([, wanted]) => wanted.some((tag) => cats.includes(tag)))?.[0] ?? null,
  };
}

export type OffLookupOptions = {
  fetch?: typeof fetch;
  baseUrl?: string;
  /** Gives up after this long (default 8 s): a slow answer must not hold the form. */
  timeoutMs?: number;
};

/** Ask Open Food Facts for a barcode. null when it doesn't know it, or on any failure. */
export async function lookupOff(code: string, opts: OffLookupOptions = {}): Promise<OffDraft | null> {
  if (!/^\d{8,14}$/.test(code)) return null;
  const abort = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = abort ? setTimeout(() => abort.abort(), opts.timeoutMs ?? 8000) : undefined;
  try {
    const r = await (opts.fetch ?? fetch)(`${opts.baseUrl ?? OFF_BASE_URL}/api/v2/product/${code}.json?fields=${FIELDS}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'Fooddex/0.1 (household inventory app)' },
      signal: abort?.signal,
    });
    if (!r.ok) return null;
    const data = (await r.json()) as { status?: number; product?: Record<string, unknown> };
    return data.status === 1 && data.product ? offDraft(data.product) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
