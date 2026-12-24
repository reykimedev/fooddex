import { z } from 'zod';
import type { Action } from './sync/actions.ts';
import type { PullResponse } from './sync/engine.ts';
import {
  Aisle, ApiErrorBody, Chain, MergeResult, ListDetail, Placement, SignedIn, StoreDetail, User, ListEntry, Overview, Place, Product, ShoppingList, StockItem, Store, UseResult,
} from './types.ts';
import { Device, Household, ItemType, ItemTypeDetail } from './types.ts';
import { Price, ProductPrices, type PriceInput } from './types.ts';
import { TypePrices } from './types.ts';
import { ListTotal } from './types.ts';
import { CustomTypeExport } from './types.ts';
import { AddressResult, Brand, OnlyHere, StoreRule, WhereToGet, type RuleInput } from './types.ts';
import { Category } from './types.ts';
import { HistoryEntry, StoreMatch } from './history.ts';
import { NotifyResult, Reminder, ReminderSettings } from './reminders.ts';
import { type CardFields, LoyaltyCard } from './cards.ts';
import { OffAccount, OffShareFields, OffSharePreview, OffShareResult } from './offShare.ts';

/** What the item screen can change on a product (everything Open Food Facts filled in is editable). */
type ProductPatch = Partial<
  Pick<
    Product,
    | 'name' | 'category' | 'icon' | 'colour' | 'min_stock' | 'min_fill' | 'auto_list' | 'type_id' | 'package_amount' | 'package_unit' | 'pack_count'
    | 'labels' | 'allergens' | 'traces' | 'nutrition' | 'nutriscore' | 'nova' | 'storage' | 'opened_days' | 'form' | 'brand' | 'sold_anywhere'
    | 'favourite'
  >
>;
type EntryFields = { form?: string | null; labels?: string[]; amount?: number | null; unit?: string | null };
/** Package size and how full the open one is; amounts change only through add and use. */
export type StockPatch = { package_amount?: number | null; package_unit?: string | null; fill_percent?: number | null; opened_on?: string | null };
type StockFields = { package_amount?: number | null; package_unit?: string | null; fill_percent?: number | null };
type TypeFields = {
  name_de?: string;
  name_en?: string;
  category?: string;
  subcategory?: string | null;
  icon?: string | null;
  colour?: ItemType['colour'];
  form?: string | null;
  off_tags?: string[];
  tags?: string[];
  own_aliases?: string[];
  min_stock?: number;
  min_fill?: number;
  repeat_every?: number;
  repeat_unit?: 'day' | 'week' | 'month';
  repeat_next?: string | null;
  auto_list?: boolean;
  opened_days?: number | null;
  list_id?: number | null;
};

const SyncPull = z.object({
  cursor: z.number(),
  reset: z.boolean(),
  changes: z.record(z.string(), z.array(z.looseObject({ uid: z.string() }))),
  deleted: z.array(z.object({ table: z.string(), uid: z.string() })),
  /** Server time; the phone's clock never stamps behind it (sync/clock.ts). */
  clock: z.string().optional(),
});
const SyncPush = z.object({
  cursor: z.number(),
  clock: z.string().optional(),
  results: z.array(
    z.object({
      id: z.string(),
      uid: z.string(),
      status: z.enum(['applied', 'merged', 'skipped', 'rejected']),
      into: z.string().optional(),
      /** Fields a newer change on the server kept. */
      kept: z.array(z.string()).optional(),
      code: z.string().optional(),
      message: z.string().optional(),
    }).loose(),
  ),
});

export class ApiError extends Error {
  status: number;
  code: string;
  details?: { field: string; message: string }[];

  constructor(status: number, code: string, message: string, details?: { field: string; message: string }[]) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type Fetch = typeof fetch;

export interface ClientOptions {
  fetch?: Fetch;
  /** The Android app signs in with a bearer token; the web app uses the session cookie. */
  token?: () => string | null;
  /** Give up on a request after this long (it then fails like a lost connection). None by default. */
  timeoutMs?: number;
}

/** One typed client for the web and the Android app. `baseUrl` is '' on the web, the server address on Android. */
export function createClient(baseUrl: string, options: ClientOptions = {}) {
  const fetchImpl = options.fetch ?? fetch;
  async function call<T>(schema: z.ZodType<T>, method: string, path: string, body?: unknown): Promise<T> {
    // X-Fooddex on every request: the server refuses cookie writes without it (CSRF protection).
    const headers: Record<string, string> = { 'X-Fooddex': '1' };
    // A form (a photo) goes as it is: fetch sets its multipart Content-Type itself.
    const form = typeof FormData !== 'undefined' && body instanceof FormData;
    if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
    const token = options.token?.();
    if (token) headers.Authorization = `Bearer ${token}`;
    // Android's fetch has no timeout of its own: a server cut off from the phone's network can keep it open for minutes.
    const abort = options.timeoutMs && typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = abort ? setTimeout(() => abort.abort(), options.timeoutMs) : undefined;
    try {
      const res = await fetchImpl(`${baseUrl}/api${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : form ? (body as FormData) : JSON.stringify(body),
        credentials: 'include',
        signal: abort?.signal,
      });
      if (res.status === 204) return undefined as T;
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        const err = ApiErrorBody.safeParse(json);
        if (err.success) throw new ApiError(res.status, err.data.error.code, err.data.error.message, err.data.error.details);
        throw new ApiError(res.status, 'error', res.statusText);
      }
      return schema.parse(json);
    } finally {
      clearTimeout(timer);
    }
  }
  const none = z.undefined();

  return {
    /** `signup_open`: anyone may make a new household here (older servers don't say: false). */
    authStatus: () => call(z.object({ setup_needed: z.boolean(), signup_open: z.boolean().default(false) }), 'GET', '/auth/status'),
    setup: (a: { username: string; display_name: string; password: string; client?: 'web' | 'app' }) => call(SignedIn, 'POST', '/auth/setup', a),
    /** A new household with you as its owner, on a server whose `signup_open` is true. */
    signup: (a: { username: string; display_name: string; password: string; household_name: string; client?: 'web' | 'app' }) =>
      call(SignedIn, 'POST', '/auth/signup', a),
    login: (a: { username: string; password: string; client?: 'web' | 'app' }) => call(SignedIn, 'POST', '/auth/login', a),
    logout: () => call(z.object({ ok: z.boolean() }), 'POST', '/auth/logout'),
    me: () => call(z.object({ user: User }), 'GET', '/auth/me'),
    createInvite: () => call(z.object({ token: z.string(), path: z.string() }), 'POST', '/auth/invites'),
    acceptInvite: (a: { token: string; username: string; display_name: string; password: string; client?: 'web' | 'app' }) =>
      call(SignedIn, 'POST', '/auth/accept', a),
    updateMe: (a: { display_name: string }) => call(z.object({ user: User }), 'PATCH', '/auth/me', a),
    changePassword: (a: { current_password: string; new_password: string }) =>
      call(z.object({ signed_out: z.number() }), 'POST', '/auth/password', a),
    devices: () => call(z.array(Device), 'GET', '/auth/sessions'),
    revokeDevice: (id: number) => call(none, 'DELETE', `/auth/sessions/${id}`),
    household: () => call(Household, 'GET', '/auth/household'),
    renameHousehold: (name: string) => call(Household, 'PATCH', '/auth/household', { name }),
    members: () => call(z.array(User), 'GET', '/auth/members'),
    removeMember: (id: number) => call(none, 'DELETE', `/auth/members/${id}`),

    // Offline sync (packages/core/src/sync): what changed since a rev, and the queued changes.
    syncPull: (since: number) => call(SyncPull, 'GET', `/sync/pull?since=${since}`) as Promise<PullResponse>,
    syncPush: (actions: Action[]) =>
      call(SyncPush, 'POST', '/sync/push', { actions: actions.map(({ id, type, uid, data, at }) => ({ id, type, uid, data, at })) }),
    /** Live updates: answers once the household changed after `since`, or after about 25 seconds. */
    syncWait: (since: number) => call(z.object({ cursor: z.number(), changed: z.boolean() }), 'GET', `/sync/wait?since=${since}`),

    overview: () => call(Overview, 'GET', '/overview'),
    places: () => call(z.array(Place), 'GET', '/places'),
    place: (id: number) => call(Place.extend({ stock: z.array(StockItem) }), 'GET', `/places/${id}`),
    placeByLabel: (code: string) => call(Place.extend({ stock: z.array(StockItem) }), 'GET', `/places/by-label/${encodeURIComponent(code)}`),
    createPlace: (p: Partial<Place> & { name: string }) => call(Place, 'POST', '/places', p),
    updatePlace: (id: number, p: Partial<Pick<Place, 'name' | 'icon' | 'colour' | 'label_code' | 'check_every_days'>>) =>
      call(Place, 'PATCH', `/places/${id}`, p),
    deletePlace: (id: number) => call(none, 'DELETE', `/places/${id}`),
    markChecked: (id: number) => call(Place, 'POST', `/places/${id}/checked`),

    products: (q = '') => call(z.array(Product), 'GET', `/products?q=${encodeURIComponent(q)}`),
    product: (id: number) => call(Product, 'GET', `/products/${id}`),
    /** A photo taken in the app becomes the product's picture (form field `photo`: JPEG, PNG or WebP, up to 6 MB). */
    uploadPhoto: (id: number, form: FormData) => call(Product, 'POST', `/products/${id}/photo`, form),
    updateProduct: (id: number, p: ProductPatch) => call(Product, 'PATCH', `/products/${id}`, p),
    createProduct: (p: Partial<Product> & { name: string }) => call(Product, 'POST', '/products', p),
    byBarcode: (code: string) =>
      call(Product.extend({ found: z.enum(['local', 'open_food_facts']) }), 'GET', `/products/barcode/${code}`),
    /** What sharing with Open Food Facts would send. Looking sends nothing. */
    offSharePreview: (id: number) => call(OffSharePreview, 'GET', `/products/${id}/off-share`),
    /** Send it: only with the member's confirm and the exact fields they saw (else 409 `changed`). */
    offShare: (id: number, fields: OffShareFields, lang: string) =>
      call(OffShareResult, 'POST', `/products/${id}/off-share`, { confirm: true, fields, lang }),
    /** The member's own Open Food Facts login for sharing. The server keeps the password sealed and never returns it. */
    offAccount: () => call(OffAccount, 'GET', '/off-share/account'),
    connectOffAccount: (username: string, password: string) => call(OffAccount, 'PUT', '/off-share/account', { username, password }),
    disconnectOffAccount: () => call(OffAccount, 'DELETE', '/off-share/account'),
    // Product history: what the household has had, ratings, taste notes, never-buy. Online only.
    history: (q = '', o: { never_buy?: boolean } = {}) =>
      call(z.array(HistoryEntry), 'GET', `/history?q=${encodeURIComponent(q)}${o.never_buy ? '&never_buy=1' : ''}`),
    checkProduct: (productId: number) => call(HistoryEntry, 'GET', `/history/product/${productId}`),
    /** Liked products due again by their usual gap, none at home or listed (#111). */
    buyAgain: () => call(z.array(Product), 'GET', '/history/buy-again'),
    /** History products on sale at the store, or in an aisle the list walks; skips never-buy and listed (#112). */
    storeMatch: (storeId: number, listId?: number) =>
      call(z.array(StoreMatch), 'GET', `/history/store-match?store_id=${storeId}${listId ? `&list_id=${listId}` : ''}`),
    /** Into the history by hand: no stock, no rating. Already there: unchanged. */
    addToHistory: (productId: number) => call(HistoryEntry, 'POST', `/history/product/${productId}`),
    /** Products like this one the household has had (type, name, tags, ingredients), with ratings and never-buy. */
    similarProducts: (productId: number) => call(z.array(HistoryEntry), 'GET', `/history/product/${productId}/similar`),
    /** A scanned barcode in the household's products only; checking never adds a product (404 when unknown). */
    checkBarcode: (code: string) => call(HistoryEntry, 'GET', `/history/barcode/${code}`),
    /** The signed-in member's own rating; both empty removes it. */
    rateProduct: (productId: number, r: { stars: number | null; note: string | null }) =>
      call(HistoryEntry, 'PUT', `/history/product/${productId}/rating`, r),
    setNeverBuy: (productId: number, never_buy: boolean) =>
      call(HistoryEntry, 'PUT', `/history/product/${productId}/never-buy`, { never_buy }),
    // Reminders: this member's open ones, what the phone should show now, and the switches. On the phone,
    // worked out from its copy (#260).
    reminders: () => call(z.object({ reminders: z.array(Reminder), settings: ReminderSettings }), 'GET', '/reminders'),
    /** What to show as notifications now; what comes back counts as shown. */
    notifyReminders: () => call(NotifyResult, 'POST', '/reminders/notify'),
    /** The phone puts one away by its key, the web by its id. */
    dismissReminder: (r: Reminder) => call(none, 'POST', `/reminders/${r.id}/dismiss`),
    dismissAllReminders: () => call(none, 'POST', '/reminders/dismiss'),
    /** Fields left out stay; null turns quiet hours or the daily summary off. */
    setReminderSettings: (r: Partial<ReminderSettings>) => call(ReminderSettings, 'PUT', '/reminders/settings', r),
    // Loyalty cards (#55): own ones and the household's shared ones. On the phone, from its copy (#261).
    cards: () => call(z.array(LoyaltyCard), 'GET', '/cards'),
    createCard: (c: CardFields) => call(LoyaltyCard, 'POST', '/cards', c),
    updateCard: (id: number, c: Partial<CardFields>) => call(LoyaltyCard, 'PATCH', `/cards/${id}`, c),
    deleteCard: (id: number) => call(none, 'DELETE', `/cards/${id}`),

    stock: (filter: { place_id?: number; product_id?: number } = {}) => {
      const q = new URLSearchParams(Object.entries(filter).map(([k, v]) => [k, String(v)]));
      return call(z.array(StockItem), 'GET', `/stock?${q}`);
    },
    addStock: (s: { product_id: number; place_id: number; quantity?: number; unit?: string; expires_on?: string | null } & StockFields) =>
      call(StockItem, 'POST', '/stock', s),
    useStock: (id: number, amount = 1) => call(UseResult, 'POST', `/stock/${id}/use`, { amount }),

    moveStock: (id: number, placeId: number) => call(StockItem, 'POST', `/stock/${id}/move`, { place_id: placeId }),
    updateStock: (id: number, patch: StockPatch) => call(StockItem, 'PATCH', `/stock/${id}`, patch),
    /** Pour the open package of `fromId` into the open one of `id` (same product or item type). */
    mergeStock: (id: number, fromId: number) => call(MergeResult, 'POST', `/stock/${id}/merge`, { from_id: fromId }),
    deleteStock: (id: number) => call(none, 'DELETE', `/stock/${id}`),

    lists: () => call(z.array(ShoppingList), 'GET', '/lists'),
    list: (id: number, storeId?: number) => call(ListDetail, 'GET', `/lists/${id}${storeId ? `?store_id=${storeId}` : ''}`),
    createList: (name: string) => call(ShoppingList, 'POST', '/lists', { name }),
    updateList: (id: number, patch: { name?: string; auto_store?: boolean }) => call(ShoppingList, 'PATCH', `/lists/${id}`, patch),
    addEntry: (
      listId: number,
      e: { name: string; note?: string; category?: string; product_id?: number; type_id?: number; chain_id?: number | null } & EntryFields,
    ) => call(ListEntry, 'POST', `/lists/${listId}/entries`, e),
    updateEntry: (id: number, e: Partial<Pick<ListEntry, 'name' | 'note' | 'category' | 'done' | 'chain_id' | 'product_id'>> & EntryFields & { store_id?: number | null }) =>
      call(ListEntry, 'PATCH', `/entries/${id}`, e),
    deleteEntry: (id: number) => call(none, 'DELETE', `/entries/${id}`),
    clearDone: (listId: number) => call(none, 'POST', `/lists/${listId}/clear-done`),
    setListStores: (listId: number, storeIds: number[]) => call(z.array(Store), 'PUT', `/lists/${listId}/stores`, { store_ids: storeIds }),

    categories: () => call(z.array(z.string()), 'GET', '/categories'),
    chains: () => call(z.object({ chains: z.array(Chain), stores: z.array(Store) }), 'GET', '/chains'),
    createChain: (name: string) => call(Chain, 'POST', '/chains', { name }),
    restoreBuiltinChains: () => call(z.object({ added: z.number() }), 'POST', '/chains/builtin'),
    deleteChain: (id: number) => call(none, 'DELETE', `/chains/${id}`),
    chainAisles: (id: number) => call(z.object({ aisles: z.array(Aisle), placements: z.array(Placement) }), 'GET', `/chains/${id}/aisles`),
    createStore: (s: { name: string; chain_id?: number | null }) => call(Store, 'POST', '/stores', s),
    store: (id: number) => call(StoreDetail, 'GET', `/stores/${id}`),
    updateStore: (id: number, patch: { name?: string; latitude?: number | null; longitude?: number | null; address?: string | null }) =>
      call(Store, 'PATCH', `/stores/${id}`, patch),
    deleteStore: (id: number) => call(none, 'DELETE', `/stores/${id}`),
    customiseStore: (id: number) => call(StoreDetail, 'POST', `/stores/${id}/customise`),
    inheritStore: (id: number) => call(StoreDetail, 'POST', `/stores/${id}/inherit`),
    createAisle: (a: { chain_id?: number; store_id?: number; name: string; categories?: string[]; tags?: string[] }) => call(Aisle, 'POST', '/aisles', a),
    updateAisle: (id: number, a: { name?: string; categories?: string[]; tags?: string[]; item_order?: string[] }) => call(Aisle, 'PATCH', `/aisles/${id}`, a),
    deleteAisle: (id: number) => call(none, 'DELETE', `/aisles/${id}`),
    orderAisles: (ids: number[]) => call(z.array(Aisle), 'PUT', '/aisles/order', { aisle_ids: ids }),
    placeItem: (p: { chain_id?: number; store_id?: number; item: string; aisle_name: string }) => call(Placement, 'PUT', '/placements', p),
    unplaceItem: (id: number) => call(none, 'DELETE', `/placements/${id}`),

    // Item types: the catalog of generic items (Milk, Mustard) and the household's own.
    types: (q = '', withHidden = false) =>
      call(z.array(ItemType), 'GET', `/types?q=${encodeURIComponent(q)}${withHidden ? '&hidden=1' : ''}`),
    itemType: (id: number) => call(ItemTypeDetail, 'GET', `/types/${id}`),
    createType: (t: TypeFields & { name_de: string }) => call(ItemType, 'POST', '/types', t),
    updateType: (id: number, t: TypeFields & { preferred_product_id?: number | null; hidden?: boolean; favourite?: boolean }) =>
      call(ItemTypeDetail, 'PATCH', `/types/${id}`, t),
    /** A starter item is hidden, the household's own deleted; its products stay without a type. */
    deleteType: (id: number) => call(none, 'DELETE', `/types/${id}`),
    typeProducts: (typeId: number) => call(z.array(Product), 'GET', `/products?type_id=${typeId}`),
    untypedProducts: () => call(z.array(Product), 'GET', '/products?untyped=1'),
    typeSuggestions: () => call(z.array(z.object({ product: Product, type: ItemType })), 'GET', '/types/suggestions'),
    assignTypes: (assignments: { product_id: number; type_id: number | null }[]) =>
      call(z.array(Product), 'POST', '/types/assign', { assignments }),
    // Prices: always estimates, per store. Open Prices fills in where the household has none.
    productPrices: (productId: number) => call(ProductPrices, 'GET', `/products/${productId}/prices`),
    addPrice: (productId: number, p: PriceInput) => call(Price, 'POST', `/products/${productId}/prices`, p),
    deletePrice: (id: number) => call(none, 'DELETE', `/prices/${id}`),
    typePrices: (typeId: number) => call(TypePrices, 'GET', `/types/${typeId}/prices`),
    listTotal: (listId: number, storeId?: number) =>
      call(ListTotal, 'GET', `/lists/${listId}/total${storeId ? `?store_id=${storeId}` : ''}`),
    /** The household's own items in the starter catalog's format, to learn from (owner only). */
    exportCustomTypes: () => call(z.object({ items: z.array(CustomTypeExport) }), 'GET', '/types/custom/export'),
    /** Places and boxes to print labels for; the ones without a code get one. */
    makeLabels: (placeIds: number[]) => call(z.array(Place), 'POST', '/places/labels', { place_ids: placeIds }),
    // Where items are sold: brands, store rules, where to get an entry, what only one place has.
    updateChain: (id: number, c: { name?: string; colour?: Chain['colour']; kind?: Chain['kind']; website?: string | null }) =>
      call(Chain, 'PATCH', `/chains/${id}`, c),
    /** The newer sections offered to a changed chain: take them (true), or keep the household's own. */
    chainLayout: (id: number, use: boolean) => call(Chain, 'POST', `/chains/${id}/layout`, { use }),
    brands: () => call(z.array(Brand), 'GET', '/brands'),
    createBrand: (name: string) => call(Brand, 'POST', '/brands', { name }),
    /** chain_ids: the chains its products are sold at; [] means anywhere. */
    updateBrand: (id: number, b: { name?: string; chain_ids?: number[] }) => call(Brand, 'PATCH', `/brands/${id}`, b),
    deleteBrand: (id: number) => call(none, 'DELETE', `/brands/${id}`),
    rules: (q: { chain_id?: number; store_id?: number; product_id?: number }) =>
      call(z.array(StoreRule), 'GET', `/rules?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]))}`),
    addRule: (r: RuleInput) => call(StoreRule, 'POST', '/rules', r),
    deleteRule: (id: number) => call(none, 'DELETE', `/rules/${id}`),
    /** A branch's own rules and the ones it follows from its chain (`from`). */
    storeRules: (storeId: number) => call(z.array(StoreRule), 'GET', `/stores/${storeId}/rules`),
    whereToGet: (entryId: number, storeId?: number | null) =>
      call(WhereToGet, 'GET', `/entries/${entryId}/where${storeId ? `?store_id=${storeId}` : ''}`),
    chainOnly: (chainId: number) => call(z.array(OnlyHere), 'GET', `/chains/${chainId}/only`),
    storeOnly: (storeId: number) => call(z.array(OnlyHere), 'GET', `/stores/${storeId}/only`),
    addressSearch: (q: string) =>
      call(z.object({ enabled: z.boolean(), results: z.array(AddressResult) }), 'GET', `/geocode?q=${encodeURIComponent(q)}`),
    // Categories: editable rows behind the category keys products, items and entries store.
    /** Every category in the household's order, with how many items and products are in it. */
    categoryRows: (withHidden = false) => call(z.array(Category), 'GET', `/categories/all${withHidden ? '?hidden=1' : ''}`),
    createCategory: (c: CategoryFields & { name_de: string; parent?: string }) => call(Category, 'POST', '/categories', c),
    updateCategory: (id: number, c: CategoryFields & { position?: number; hidden?: boolean }) =>
      call(Category, 'PATCH', `/categories/${id}`, c),
    /** Category ids in the new order; the ones left out follow in their order. */
    orderCategories: (ids: number[]) => call(z.array(Category), 'POST', '/categories/order', { ids }),
    /** A starter category is hidden; the household's own is deleted and its items move to `intoId`, else "Other". */
    deleteCategory: (id: number, intoId?: number) => call(none, 'DELETE', `/categories/${id}${intoId ? `?into=${intoId}` : ''}`),
  };
}

export type Client = ReturnType<typeof createClient>;

/** What a category's editor can change. */
export type CategoryFields = { name_de?: string; name_en?: string; icon?: string | null; colour?: Category['colour'] };
