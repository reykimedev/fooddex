import { ApiError, type Client } from '../api.ts';
import { byDue } from '../due.ts';
import type {
  Aisle,
  Chain,
  Category,
  ItemType,
  ItemTypeDetail,
  ListDetail,
  ListEntry,
  Overview,
  Favourite,
  Place,
  Placement,
  Product,
  ShoppingList,
  StockItem,
  Store,
  StoreDetail,
  StoreRule,
  UseResult,
} from '../types.ts';
import type { HistoryEntry, ProductRating } from '../history.ts';
import { collator } from '../listLook.ts';
import { openedUseBy, useBy } from '../opened.ts';
import { offDetails } from '../types.ts';
import type { ActionData, ActionType } from './actions.ts';
import type { SyncEngine } from './engine.ts';
import { averageStars, buyAgain, historyOfProduct, historyRows, ratingsOf, similarInHistory } from './history.ts';
import type { AisleRow, CategoryRow, EntryRow, HistoryRow, ListRow, PlaceRow, PlacementRow, ProductRow, RuleRow, StockRow, StoreRow, TableName, Tables, TypeRow } from './rows.ts';
import { sortEntries, storeAisles } from './sorting.ts';

/**
 * Rows made offline have no server id yet. They get a stable negative id on this phone, so screens
 * can keep using number ids; once the server has the row, its real id is used and the old one still resolves.
 */
const tempIds = new Map<string, number>();
const tempUids = new Map<number, string>();
function idOf(row: { uid: string; id?: number | null } | undefined | null): number | null {
  if (!row) return null;
  if (row.id != null) return row.id;
  let id = tempIds.get(row.uid);
  if (id === undefined) {
    id = -(tempIds.size + 1);
    tempIds.set(row.uid, id);
    tempUids.set(id, row.uid);
  }
  return id;
}

function uidFor(t: Tables, table: TableName, id: number): string {
  const temp = tempUids.get(id);
  if (temp) return temp;
  const row = Object.values(t[table] as Record<string, { uid: string; id?: number | null }>).find((r) => r.id === id);
  if (!row) throw new ApiError(404, 'not_found', `${table} ${id} not found`);
  return row.uid;
}

/** The server is known to be down and only it can answer (a code nobody here has yet). */
const offline = () => new ApiError(0, 'offline', 'Server not reachable');
/** A 13-digit code with a leading 0 is the 12-digit UPC-A. */
const shortCode = (code: string) => (/^0\d{12}$/.test(code) ? code.slice(1) : code);

const byPosition = <T extends { position: number; id?: number | null }>(a: T, b: T) =>
  a.position - b.position || (a.id ?? 1e12) - (b.id ?? 1e12);
// One shared collator: localeCompare sets up a new one per call on Android, slow over the whole catalog.
const compare = collator();
const byName = <T extends { name: string }>(a: T, b: T) => compare(a.name, b.name);
const byExpiry = (a: StockRow, b: StockRow) => (a.expires_on ?? '9999').localeCompare(b.expires_on ?? '9999');

export type OfflineOptions = {
  /** Days before expiry a batch counts as "use soon" (the server's FOODDEX_USE_SOON_DAYS). */
  useSoonDays?: number;
  today?: () => Date;
  /** Who is signed in on this phone (remembered, so also offline): for "my rating" and never-buy by. */
  me?: () => Promise<{ id: number; display_name: string } | null>;
};

/**
 * The same client the screens already use, answered from the phone's copy (SyncEngine.view).
 * Changes the engine can queue work offline; the rest (stores, aisles, sign-in, invites) go to the
 * server as before and are followed by a sync.
 */
export function createOfflineClient(online: Client, engine: SyncEngine, opts: OfflineOptions = {}): Client {
  const today = () => (opts.today ?? (() => new Date()))().toISOString().slice(0, 10);
  const daysLeft = (d: string | null) => (d ? Math.round((Date.parse(d) - Date.parse(today())) / 864e5) : null);
  const soonLimit = () => new Date(Date.parse(today()) + (opts.useSoonDays ?? 3) * 864e5).toISOString().slice(0, 10);
  const kick = () => void engine.sync();

  /** Use the copy once it has been filled; before the very first sync, ask the server. */
  async function view(): Promise<Tables | null> {
    if (engine.cursor === 0) await engine.sync();
    return engine.cursor === 0 ? null : engine.view;
  }
  async function local<T>(fromCopy: (t: Tables) => T, fromServer: () => Promise<T>): Promise<T> {
    const t = await view();
    return t ? fromCopy(t) : fromServer();
  }
  async function queue<T extends ActionType>(type: T, data: ActionData[T], uid?: string): Promise<string> {
    const u = await engine.apply(type, data, uid);
    kick();
    return engine.resolve(u);
  }
  /** Online only, then fetch what it changed. */
  const thenSync =
    <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      const r = await f(...a);
      await engine.sync();
      return r;
    };

  // Shapes the server's endpoints return (fooddex/serialize.py).

  const placeOut = (t: Tables, p: PlaceRow): Place => {
    const stock = Object.values(t.stock).filter((s) => s.place_uid === p.uid);
    const limit = soonLimit();
    return {
      id: idOf(p)!,
      name: p.name,
      kind: p.kind,
      parent_id: idOf(p.parent_uid ? t.places[p.parent_uid] : null),
      icon: p.icon,
      colour: p.colour as Place['colour'],
      label_code: p.label_code,
      check_every_days: p.check_every_days,
      last_checked_at: p.last_checked_at,
      position: p.position,
      item_count: stock.length,
      use_soon_count: stock.filter((s) => s.quantity > 0 && s.expires_on && s.expires_on <= limit).length,
    };
  };
  /** Rows left at 0, one per thing there is none of anywhere, newest first (as services.used_up). */
  const usedUp = (t: Tables) => {
    const seen = new Set<string>();
    return Object.values(t.stock)
      .filter((s) => s.quantity <= 0)
      .reverse()
      .filter((s) => !seen.has(s.product_uid) && inStock(t, s.product_uid) <= 0 && seen.add(s.product_uid))
      .map((s) => {
        const type = t.products[s.product_uid]?.type_uid ?? null;
        const onList = Object.values(t.entries).some((e) => !e.done && (e.product_uid === s.product_uid || (type !== null && e.type_uid === type)));
        return { ...stockOut(t, s), on_list: onList };
      });
  };
  /** Starred items and products, as services.favourites: how many are at home, and whether one is on a list. */
  const favourites = (t: Tables): Favourite[] => {
    const open = Object.values(t.entries).filter((e) => !e.done);
    const types = Object.values(t.types).filter((x) => x.favourite && !x.hidden).map((x): Favourite => {
      const products = Object.values(t.products).filter((p) => p.type_uid === x.uid);
      const uids = new Set(products.map((p) => p.uid));
      return {
        kind: 'type', id: idOf(x)!, name_de: x.name_de, name_en: x.name_en, brand: null, category: x.category,
        icon: x.icon, colour: x.colour as Favourite['colour'], unit: x.unit ?? null,
        in_stock: products.reduce((n, p) => n + inStock(t, p.uid), 0),
        on_list: open.some((e) => e.type_uid === x.uid || (e.product_uid != null && uids.has(e.product_uid))
          || [x.name_de, x.name_en].some((n) => n.toLowerCase() === e.name.toLowerCase())),
      };
    });
    const products = Object.values(t.products).filter((p) => p.favourite).map((p): Favourite => ({
      kind: 'product', id: idOf(p)!, name_de: p.name, name_en: p.name, brand: p.brand, category: p.category,
      icon: p.icon, colour: p.colour as Favourite['colour'], unit: null, in_stock: inStock(t, p.uid),
      on_list: open.some((e) => e.product_uid === p.uid || (p.type_uid != null && e.type_uid === p.type_uid)),
    }));
    return [...types, ...products].sort((a, b) => compare(a.name_en.toLowerCase(), b.name_en.toLowerCase()));
  };
  const inStock = (t: Tables, uid: string) =>
    Object.values(t.stock).filter((s) => s.product_uid === uid).reduce((n, s) => n + s.quantity, 0);
  const productOut = (t: Tables, p: ProductRow): Product => ({
    id: idOf(p)!,
    name: p.name,
    barcode: p.barcode,
    brand: p.brand,
    category: p.category,
    icon: p.icon,
    colour: p.colour as Product['colour'],
    image_url: p.image_url ?? null,
    min_stock: p.min_stock,
    min_fill: p.min_fill ?? 0,
    list_id: idOf(p.list_uid ? t.lists[p.list_uid] : null),
    auto_list: p.auto_list ?? true,
    source: p.source,
    in_stock: inStock(t, p.uid),
    type_id: idOf(p.type_uid ? t.types[p.type_uid] : null),
    type_name_de: (p.type_uid && t.types[p.type_uid]?.name_de) || null,
    type_name_en: (p.type_uid && t.types[p.type_uid]?.name_en) || null,
    package_amount: p.package_amount ?? null,
    package_unit: p.package_unit ?? null,
    pack_count: p.pack_count ?? null,
    off_categories: p.off_categories ?? [],
    labels: p.labels ?? [],
    allergens: p.allergens ?? [],
    traces: p.traces ?? [],
    nutrition: p.nutrition ?? {},
    nutriscore: p.nutriscore ?? null,
    nova: p.nova ?? null,
    storage: p.storage ?? null,
    opened_days: p.opened_days ?? null,
    opened_days_suggested: null,
    form: p.form ?? null,
    brand_id: idOf(p.brand_uid ? t.brands[p.brand_uid] : null),
    sold_anywhere: p.sold_anywhere ?? false,
    favourite: p.favourite ?? false,
    details: offDetails(p.off_data),
  });
  const ruleOut = (t: Tables, r: RuleRow): StoreRule => ({
    id: idOf(r) ?? -1,
    chain_id: idOf(r.chain_uid ? t.chains[r.chain_uid] : null),
    store_id: idOf(r.store_uid ? t.stores[r.store_uid] : null),
    kind: r.kind,
    brand_id: idOf(r.brand_uid ? t.brands[r.brand_uid] : null),
    product_id: idOf(r.product_uid ? t.products[r.product_uid] : null),
    type_id: idOf(r.type_uid ? t.types[r.type_uid] : null),
    item: r.item,
    off_tag: r.off_tag,
    created_at: r.created_at ?? new Date().toISOString(),
  });
  const typeOut = (t: Tables, x: TypeRow): ItemType => {
    const products = Object.values(t.products).filter((p) => p.type_uid === x.uid);
    return {
      id: idOf(x)!,
      key: x.key,
      name_de: x.name_de,
      name_en: x.name_en,
      category: x.category,
      icon: x.icon,
      colour: x.colour as ItemType['colour'],
      off_tags: x.off_tags ?? [],
      tags: x.tags ?? [],
      form: x.form,
      min_stock: x.min_stock,
      min_fill: x.min_fill ?? 0,
      repeat_every: x.repeat_every ?? 0,
      repeat_unit: x.repeat_unit ?? 'week',
      repeat_next: x.repeat_next ?? null,
      auto_list: x.auto_list,
      list_id: idOf(x.list_uid ? t.lists[x.list_uid] : null),
      preferred_product_id: idOf(x.preferred_product_uid ? t.products[x.preferred_product_uid] : null),
      hidden: x.hidden,
      favourite: x.favourite ?? false,
      product_count: products.length,
      in_stock: products.reduce((n, p) => n + inStock(t, p.uid), 0),
      unit: x.unit ?? null,
      opened_days: x.opened_days ?? null,
    };
  };
  const categoryOut = (t: Tables, c: CategoryRow): Category => ({
    id: idOf(c)!,
    uid: c.uid,
    key: c.key,
    name_de: c.name_de,
    name_en: c.name_en,
    icon: c.icon,
    colour: c.colour as Category['colour'],
    position: c.position,
    starter: c.starter,
    hidden: c.hidden,
    item_count: Object.values(t.types).filter((x) => x.category === c.key).length,
    product_count: Object.values(t.products).filter((p) => p.category === c.key).length,
  });
  const typeDetail = (t: Tables, x: TypeRow): ItemTypeDetail => ({
    ...typeOut(t, x),
    products: Object.values(t.products).filter((p) => p.type_uid === x.uid).sort(byName).map((p) => productOut(t, p)),
  });
  const byType = (a: TypeRow, b: TypeRow) => compare(a.category, b.category) || compare(a.name_de, b.name_de);
  /** As services.open_twice: open batches of one product, or of one item type, open more than once. */
  const openTwice = (t: Tables): StockRow[][] => {
    const groups = new Map<string, StockRow[]>();
    const open = Object.values(t.stock).filter((s) => s.fill_percent != null).sort((a, b) => a.fill_percent! - b.fill_percent!);
    for (const s of open) {
      const type = t.products[s.product_uid]?.type_uid;
      const key = type ? `type:${type}` : `product:${s.product_uid}`;
      groups.set(key, [...(groups.get(key) ?? []), s]);
    }
    return [...groups.values()].filter((g) => g.length > 1);
  };
  const stockOut = (t: Tables, s: StockRow): StockItem => {
    const product = t.products[s.product_uid];
    const place = t.places[s.place_uid];
    const rule = product?.opened_days ?? (product?.type_uid ? t.types[product.type_uid]?.opened_days : null) ?? null;
    const openBy = openedUseBy(s.opened_on, rule);
    return {
      id: idOf(s)!,
      product_id: idOf(product)!,
      product_name: product?.name ?? '',
      icon: product?.icon ?? null,
      category: product?.category ?? 'Other',
      place_id: idOf(place)!,
      place_name: place?.name ?? '',
      quantity: s.quantity,
      unit: s.unit,
      expires_on: s.expires_on,
      days_left: daysLeft(useBy(s.expires_on, openBy)),
      opened_on: s.opened_on,
      opened_use_by: openBy,
      colour: (product?.colour as StockItem['colour']) ?? null,
      package_amount: s.package_amount ?? null,
      package_unit: s.package_unit ?? null,
      fill_percent: s.fill_percent ?? null,
    };
  };
  const entryOut = (t: Tables, e: EntryRow): ListEntry => {
    const chain = e.chain_uid ? t.chains[e.chain_uid] : undefined;
    return {
      id: idOf(e)!,
      list_id: idOf(t.lists[e.list_uid])!,
      product_id: idOf(e.product_uid ? t.products[e.product_uid] : null),
      name: e.name,
      note: e.note,
      category: e.category,
      done: e.done,
      reason: e.reason,
      chain_id: idOf(chain),
      chain_name: chain?.name ?? null,
      type_id: idOf(e.type_uid ? t.types[e.type_uid] : null),
      product_name: (e.product_uid && t.products[e.product_uid]?.name) || null,
      form: e.form ?? null,
      labels: e.labels ?? [],
      amount: e.amount ?? null,
      unit: e.unit ?? null,
      package_amount: (e.product_uid && t.products[e.product_uid]?.package_amount) || null,
      package_unit: (e.product_uid && t.products[e.product_uid]?.package_unit) || null,
    };
  };
  const storeOut = (t: Tables, s: StoreRow): Store => {
    const chain = s.chain_uid ? t.chains[s.chain_uid] : undefined;
    return {
      id: idOf(s)!,
      chain_id: idOf(chain),
      chain_name: chain?.name ?? null,
      name: s.name,
      label: chain ? `${chain.name} ${s.name}` : s.name,
      own_aisles: s.own_aisles,
      latitude: s.latitude,
      longitude: s.longitude,
      address: s.address ?? null,
    };
  };
  const aisleOut = (t: Tables, a: AisleRow): Aisle => ({
    id: idOf(a)!,
    chain_id: idOf(a.chain_uid ? t.chains[a.chain_uid] : null),
    store_id: idOf(a.store_uid ? t.stores[a.store_uid] : null),
    name: a.name,
    position: a.position,
    categories: a.categories,
    tags: a.tags ?? [],
  });
  const placementOut = (t: Tables, p: PlacementRow): Placement => ({
    id: idOf(p)!,
    chain_id: idOf(p.chain_uid ? t.chains[p.chain_uid] : null),
    store_id: idOf(p.store_uid ? t.stores[p.store_uid] : null),
    item: p.item,
    aisle_name: p.aisle_name,
  });
  const listOut = (t: Tables, l: ListRow): ShoppingList => ({
    id: idOf(l)!,
    name: l.name,
    position: l.position,
    auto_store: l.auto_store,
    open_count: Object.values(t.entries).filter((e) => e.list_uid === l.uid && !e.done).length,
  });
  const storeDetail = (t: Tables, s: StoreRow): StoreDetail => {
    const own = !!s.own_aisles || s.chain_uid == null;
    const placements = Object.values(t.placements);
    return {
      ...storeOut(t, s),
      aisles: storeAisles(t, s).map((a) => aisleOut(t, a)),
      aisles_from: own ? 'store' : 'chain',
      placements: placements.filter((p) => p.store_uid === s.uid).map((p) => placementOut(t, p)),
      chain_placements: s.chain_uid ? placements.filter((p) => p.chain_uid === s.chain_uid).map((p) => placementOut(t, p)) : [],
    };
  };
  const placeWithStock = (t: Tables, p: PlaceRow) => ({
    ...placeOut(t, p),
    stock: Object.values(t.stock).filter((s) => s.place_uid === p.uid).sort(byExpiry).map((s) => stockOut(t, s)),
  });
  const after = async <T>(f: (t: Tables) => T): Promise<T> => f(engine.view);
  /** A product of the household by its barcode; UPC-A and its EAN-13 form (a leading 0) are the same code. */
  const byCode = (t: Tables, code: string) => {
    const c = shortCode(code);
    return Object.values(t.products).find((p) => p.barcode === code) ?? Object.values(t.products).find((p) => !!p.barcode && shortCode(p.barcode) === c);
  };
  /** The Check view from the copy (#256): what is at home, what the household thought of it, and never-buy. */
  const checkOut = (t: Tables, p: ProductRow, me: number | null, h: HistoryRow | undefined = historyOfProduct(t, p.uid)): HistoryEntry => {
    const ratings = ratingsOf(t, h).map((r): ProductRating => ({
      user_id: r.user_id,
      user_name: r.user_name ?? '',
      mine: r.user_id === me,
      stars: r.stars,
      note: r.note,
      updated_at: r.updated_at,
    }));
    return {
      product: productOut(t, p),
      in_history: !!h,
      first_seen_at: h?.first_seen_at ?? null,
      last_added_at: h?.last_added_at ?? null,
      last_bought_at: h?.last_bought_at ?? null,
      times_added: h?.times_added ?? 0,
      never_buy: !!h?.never_buy,
      never_buy_by: (h?.never_buy && h.never_buy_by_name) || null,
      never_buy_at: h?.never_buy_at ?? null,
      ratings,
      my_rating: ratings.find((r) => r.mine) ?? null,
      average_stars: averageStars(ratingsOf(t, h)),
      stock: Object.values(t.stock).filter((s) => s.product_uid === p.uid && s.quantity > 0).map((s) => stockOut(t, s)),
    };
  };
  const whoAmI = async () => (await opts.me?.().catch(() => null)) ?? null;
  /** A history change to one product, queued; answers with the product's Check view. */
  const historyChange = async <T extends 'history.add' | 'history.rate' | 'history.never_buy'>(type: T, id: number, data: ActionData[T]) => {
    const me = await whoAmI();
    const uid = await queue(type, data, uidFor(engine.view, 'products', id));
    return after((v) => checkOut(v, v.products[uid], me?.id ?? null));
  };

  return {
    ...online,

    overview: () =>
      local(
        (t): Overview => {
          const limit = soonLimit();
          const stock = Object.values(t.stock);
          return {
            item_count: stock.length,
            use_soon: stock.filter((s) => s.quantity > 0 && s.expires_on && s.expires_on <= limit).sort(byExpiry).map((s) => stockOut(t, s)).sort(byDue),
            low_stock: Object.values(t.products)
              .filter((p) => p.min_stock > 0 && inStock(t, p.uid) <= p.min_stock)
              .map((p) => productOut(t, p)),
            open_list_entries: Object.values(t.entries).filter((e) => !e.done).length,
            open_twice: openTwice(t).map((g) => g.map((s) => stockOut(t, s))),
            used_up: usedUp(t),
            favourites: favourites(t),
          };
        },
        online.overview,
      ),
    places: () => local((t) => Object.values(t.places).sort(byPosition).map((p) => placeOut(t, p)), online.places),
    place: (id) => local((t) => placeWithStock(t, t.places[uidFor(t, 'places', id)]), () => online.place(id)),
    placeByLabel: (code) =>
      local(
        (t) => {
          const p = Object.values(t.places).find((x) => x.label_code === code);
          if (!p) throw new ApiError(404, 'not_found', 'Label not found');
          return placeWithStock(t, p);
        },
        () => online.placeByLabel(code),
      ),
    createPlace: async (p) => {
      const t = engine.view;
      const parent = p.parent_id != null ? uidFor(t, 'places', p.parent_id) : null;
      const uid = await queue('place.create', {
        name: p.name,
        kind: p.kind,
        parent_uid: parent,
        icon: p.icon,
        colour: p.colour,
        label_code: p.label_code,
        check_every_days: p.check_every_days,
      });
      return after((v) => placeOut(v, v.places[uid]));
    },
    updatePlace: async (id, patch) => {
      const uid = await queue('place.update', patch, uidFor(engine.view, 'places', id));
      return after((v) => placeOut(v, v.places[uid]));
    },
    deletePlace: async (id) => {
      await queue('place.delete', {}, uidFor(engine.view, 'places', id));
    },
    markChecked: async (id) => {
      const uid = await queue('place.checked', {}, uidFor(engine.view, 'places', id));
      return after((v) => placeOut(v, v.places[uid]));
    },

    products: (q = '') =>
      local(
        (t) =>
          Object.values(t.products)
            .filter((p) => !q || `${p.name} ${p.brand ?? ''}`.toLowerCase().includes(q.toLowerCase()))
            .sort(byName)
            // All of them from the copy (#257): only a search is cut short.
            .slice(0, q ? 50 : undefined)
            .map((p) => productOut(t, p)),
        () => online.products(q),
      ),
    product: (id) => local((t) => productOut(t, t.products[uidFor(t, 'products', id)]), () => online.product(id)),
    updateProduct: async (id, patch) => {
      const t = engine.view;
      const { type_id, ...rest } = patch;
      const data: ActionData['product.update'] = { ...rest };
      if (type_id !== undefined) data.type_uid = type_id == null ? null : uidFor(t, 'types', type_id);
      const uid = await queue('product.update', data, uidFor(t, 'products', id));
      return after((v) => productOut(v, v.products[uid]));
    },
    createProduct: async (p) => {
      const t = engine.view;
      const uid = await queue('product.create', {
        name: p.name,
        barcode: p.barcode,
        brand: p.brand,
        category: p.category,
        icon: p.icon,
        colour: p.colour,
        min_stock: p.min_stock,
        auto_list: p.auto_list,
        list_uid: p.list_id != null ? uidFor(t, 'lists', p.list_id) : null,
        type_uid: p.type_id != null ? uidFor(t, 'types', p.type_id) : undefined,
        form: p.form,
        labels: p.labels,
        package_amount: p.package_amount,
        package_unit: p.package_unit,
        pack_count: p.pack_count,
        // Filled from Open Food Facts asked by the phone while the server was down (#239).
        allergens: p.allergens,
        traces: p.traces,
        nutrition: p.nutrition,
        nutriscore: p.nutriscore,
        nova: p.nova,
        storage: p.storage,
      });
      return after((v) => productOut(v, v.products[uid]));
    },
    byBarcode: async (code) => {
      const t = await view();
      const known = t && byCode(t, code);
      if (t && known) return { ...productOut(t, known), found: 'local' as const };
      // Unknown here: Open Food Facts is asked through the server, which needs the network. A server
      // already known to be down is not waited for (#237); a sync checks whether it is back.
      kick();
      if (engine.status.online === false) throw offline();
      return online.byBarcode(code);
    },
    // The Check tab and the buy history, from the phone's copy (#237, #256). Only the household's products
    // are checked, so an unknown code is unknown here too.
    checkBarcode: async (code) => {
      const t = await view();
      if (!t) return online.checkBarcode(code);
      const known = byCode(t, code);
      if (!known) throw new ApiError(404, 'not_found', 'Not one of the household\'s products');
      return checkOut(t, known, (await whoAmI())?.id ?? null);
    },
    checkProduct: async (id) => {
      const me = (await whoAmI())?.id ?? null;
      return local((t) => checkOut(t, t.products[uidFor(t, 'products', id)], me), () => online.checkProduct(id));
    },
    history: async (q = '', o = {}) => {
      const me = (await whoAmI())?.id ?? null;
      const needle = q.trim().toLowerCase();
      return local(
        (t) => {
          const match = (p: ProductRow) => {
            if (!needle) return true;
            const type = p.type_uid ? t.types[p.type_uid] : undefined;
            return p.barcode === q.trim() || [p.name, p.brand, type?.name_de, type?.name_en].some((x) => !!x && x.toLowerCase().includes(needle));
          };
          return historyRows(t, match, !!o.never_buy).map((h) => checkOut(t, t.products[h.product_uid], me, h));
        },
        () => online.history(q, o),
      );
    },
    similarProducts: async (id) => {
      const me = (await whoAmI())?.id ?? null;
      return local(
        (t) => similarInHistory(t, t.products[uidFor(t, 'products', id)]).map((h) => checkOut(t, t.products[h.product_uid], me, h)),
        () => online.similarProducts(id),
      );
    },
    buyAgain: () => local((t) => buyAgain(t, (opts.today ?? (() => new Date()))()).map((p) => productOut(t, p)), online.buyAgain),
    addToHistory: (id) => historyChange('history.add', id, {}),
    rateProduct: async (id, r) => historyChange('history.rate', id, { ...r, user_id: (await whoAmI())?.id ?? null }),
    setNeverBuy: async (id, never_buy) => {
      const me = await whoAmI();
      return historyChange('history.never_buy', id, { never_buy, user_id: me?.id ?? null, user_name: me?.display_name ?? null });
    },

    stock: (filter = {}) =>
      local(
        (t) => {
          const place = filter.place_id != null ? uidFor(t, 'places', filter.place_id) : null;
          const product = filter.product_id != null ? uidFor(t, 'products', filter.product_id) : null;
          return Object.values(t.stock)
            .filter((s) => (!place || s.place_uid === place) && (!product || s.product_uid === product))
            .sort(byExpiry)
            .map((s) => stockOut(t, s));
        },
        () => online.stock(filter),
      ),
    addStock: async (s) => {
      const t = engine.view;
      const productUid = uidFor(t, 'products', s.product_id);
      const placeUid = uidFor(t, 'places', s.place_id);
      const uid = await queue('stock.add', {
        product_uid: productUid,
        place_uid: placeUid,
        quantity: s.quantity,
        unit: s.unit,
        expires_on: s.expires_on,
        package_amount: s.package_amount,
        package_unit: s.package_unit,
        fill_percent: s.fill_percent,
      });
      // A second one of the same thing joins the batch already there, so no row has the new uid.
      return after((v) => {
        const rows = Object.values(v.stock).filter((r) => r.product_uid === productUid && r.place_uid === placeUid);
        const row = v.stock[engine.resolve(uid)] ?? rows.find((r) => r.expires_on === (s.expires_on ?? null)) ?? rows[0];
        if (!row) throw new Error('stock.add left no row');
        return stockOut(v, row);
      });
    },
    useStock: async (id, amount = 1): Promise<UseResult> => {
      const t = engine.view;
      const uid = uidFor(t, 'stock', id);
      const product = t.stock[uid]?.product_uid;
      const entry = engine.newId();
      await queue('stock.use', { amount, entry_uid: entry }, uid);
      return after((v) => ({
        left: product ? inStock(v, product) : 0,
        added_to_list: v.entries[entry] ? entryOut(v, v.entries[entry]) : null,
      }));
    },
    updateStock: async (id, patch) => {
      const t = engine.view;
      const uid = await queue('stock.update', patch, uidFor(t, 'stock', id));
      return after((v) => stockOut(v, v.stock[uid]));
    },
    mergeStock: async (id, fromId) => {
      const t = engine.view;
      const uid = uidFor(t, 'stock', id);
      const entry = engine.newId();
      await queue('stock.merge', { from_uid: uidFor(t, 'stock', fromId), entry_uid: entry }, uid);
      return after((v) => ({
        stock: stockOut(v, v.stock[uid]),
        added_to_list: v.entries[entry] ? entryOut(v, v.entries[entry]) : null,
      }));
    },
    deleteStock: async (id) => {
      await queue('stock.delete', {}, uidFor(engine.view, 'stock', id));
    },
    moveStock: async (id, placeId) => {
      const t = engine.view;
      const uid = await queue('stock.move', { place_uid: uidFor(t, 'places', placeId) }, uidFor(t, 'stock', id));
      return after((v) => stockOut(v, v.stock[uid]));
    },

    lists: () => local((t) => Object.values(t.lists).sort(byPosition).map((l) => listOut(t, l)), online.lists),
    list: (id, storeId) =>
      local(
        (t): ListDetail => {
          const l = t.lists[uidFor(t, 'lists', id)];
          const linked = l.store_uids.map((u) => t.stores[u]).filter(Boolean).sort(byName);
          const picked = storeId != null ? Object.values(t.stores).find((s) => idOf(s) === storeId) : undefined;
          const store = picked ?? linked[0] ?? null;
          const entries = Object.values(t.entries).filter((e) => e.list_uid === l.uid);
          return {
            ...listOut(t, l),
            store: store ? storeOut(t, store) : null,
            stores: linked.map((s) => storeOut(t, s)),
            groups: sortEntries(t, entries, store).map((g) => ({
              title: g.title,
              aisle_id: idOf(g.aisle_uid ? t.aisles[g.aisle_uid] : null),
              only_at: g.only_at,
              away: g.away,
              where: g.where,
              entries: g.entries.map((e) => entryOut(t, e)),
            })),
          };
        },
        () => online.list(id, storeId),
      ),
    createList: async (name) => {
      const uid = await queue('list.create', { name });
      return after((v) => listOut(v, v.lists[uid]));
    },
    updateList: async (id, patch) => {
      const uid = await queue('list.update', patch, uidFor(engine.view, 'lists', id));
      return after((v) => listOut(v, v.lists[uid]));
    },
    addEntry: async (listId, e) => {
      const t = engine.view;
      const uid = await queue('entry.create', {
        list_uid: uidFor(t, 'lists', listId),
        name: e.name,
        note: e.note,
        category: e.category,
        product_uid: e.product_id != null ? uidFor(t, 'products', e.product_id) : null,
        chain_uid: e.chain_id != null ? uidFor(t, 'chains', e.chain_id) : null,
        type_uid: e.type_id != null ? uidFor(t, 'types', e.type_id) : null,
        form: e.form,
        labels: e.labels,
        amount: e.amount,
        unit: e.unit,
      });
      return after((v) => entryOut(v, v.entries[engine.resolve(uid)]));
    },
    updateEntry: async (id, e) => {
      const t = engine.view;
      const { chain_id, product_id, store_id, ...rest } = e;
      const data: ActionData['entry.update'] = { ...rest };
      if (store_id != null) data.store_uid = uidFor(t, 'stores', store_id);
      if (chain_id !== undefined) data.chain_uid = chain_id == null ? null : uidFor(t, 'chains', chain_id);
      if (product_id !== undefined) data.product_uid = product_id == null ? null : uidFor(t, 'products', product_id);
      const uid = await queue('entry.update', data, uidFor(t, 'entries', id));
      return after((v) => entryOut(v, v.entries[uid]));
    },
    // "Not here" works offline in the shop; the rest of the store rules are edited online.
    addRule: async (r) => {
      const t = engine.view;
      const ref = (table: TableName, id: number | null | undefined) => (id == null ? null : uidFor(t, table, id));
      const uid = await queue('rule.create', {
        chain_uid: ref('chains', r.chain_id),
        store_uid: ref('stores', r.store_id),
        kind: r.kind,
        brand_uid: ref('brands', r.brand_id),
        product_uid: ref('products', r.product_id),
        type_uid: ref('types', r.type_id),
        item: r.item ?? null,
        off_tag: r.off_tag ?? null,
      });
      return after((v) => ruleOut(v, v.rules[engine.resolve(uid)]));
    },
    deleteRule: async (id) => {
      await queue('rule.delete', {}, uidFor(engine.view, 'rules', id));
    },
    deleteEntry: async (id) => {
      await queue('entry.delete', {}, uidFor(engine.view, 'entries', id));
    },
    clearDone: async (listId) => {
      const t = engine.view;
      const uid = uidFor(t, 'lists', listId);
      const done = Object.values(t.entries).filter((e) => e.list_uid === uid && e.done).map((e) => e.uid);
      await queue('list.clear_done', { entry_uids: done }, uid);
    },

    // Read offline, changed online only.
    categories: async () => {
      if (engine.status.online !== false) {
        try {
          return await online.categories();
        } catch {
          // fall through to the copy
        }
      }
      const t = engine.view;
      const rows = Object.values(t.categories).filter((c) => !c.hidden).sort(byPosition);
      if (rows.length) return rows.map((c) => c.key);
      return [...new Set([...Object.values(t.products), ...Object.values(t.entries)].map((x) => x.category))].sort();
    },
    chains: () =>
      local(
        (t) => {
          const stores = Object.values(t.stores);
          const chains: Chain[] = Object.values(t.chains)
            .sort(byName)
            .map((c) => ({
              id: idOf(c)!,
              name: c.name,
              colour: c.colour as Chain['colour'],
              stores: stores.filter((s) => s.chain_uid === c.uid).sort(byName).map((s) => storeOut(t, s)),
              builtin_key: c.builtin_key ?? null,
              website: c.website ?? null,
              kind: (c.kind ?? 'supermarket') as Chain['kind'],
            }));
          return { chains, stores: stores.filter((s) => !s.chain_uid).sort(byName).map((s) => storeOut(t, s)) };
        },
        online.chains,
      ),
    store: (id) => local((t) => storeDetail(t, t.stores[uidFor(t, 'stores', id)]), () => online.store(id)),
    chainAisles: (id) =>
      local(
        (t) => {
          const uid = uidFor(t, 'chains', id);
          return {
            aisles: Object.values(t.aisles).filter((a) => a.chain_uid === uid).sort(byPosition).map((a) => aisleOut(t, a)),
            placements: Object.values(t.placements).filter((p) => p.chain_uid === uid).map((p) => placementOut(t, p)),
          };
        },
        () => online.chainAisles(id),
      ),
    setListStores: thenSync(online.setListStores),
    createChain: thenSync(online.createChain),
    deleteChain: thenSync(online.deleteChain),
    createStore: thenSync(online.createStore),
    updateStore: thenSync(online.updateStore),
    deleteStore: thenSync(online.deleteStore),
    customiseStore: thenSync(online.customiseStore),
    inheritStore: thenSync(online.inheritStore),
    createAisle: thenSync(online.createAisle),
    updateAisle: thenSync(online.updateAisle),
    deleteAisle: thenSync(online.deleteAisle),
    orderAisles: thenSync(online.orderAisles),
    placeItem: thenSync(online.placeItem),
    unplaceItem: thenSync(online.unplaceItem),

    // Item types: read and changed offline. Suggestions need the server's matching, so they stay online.
    types: (q = '', withHidden = false) =>
      local(
        (t) => {
          const n = q.toLowerCase();
          return Object.values(t.types)
            .filter((x) => (withHidden || !x.hidden) && (!n || x.name_de.toLowerCase().includes(n) || x.name_en.toLowerCase().includes(n)
              || (x.tags ?? []).some((tag) => tag.toLowerCase().includes(n))))
            .sort(byType)
            .map((x) => typeOut(t, x));
        },
        () => online.types(q, withHidden),
      ),
    itemType: (id) => local((t) => typeDetail(t, t.types[uidFor(t, 'types', id)]), () => online.itemType(id)),
    createType: async (x) => {
      const t = engine.view;
      const { list_id, ...rest } = x;
      const uid = await queue('type.create', { ...rest, list_uid: list_id != null ? uidFor(t, 'lists', list_id) : null });
      return after((v) => typeOut(v, v.types[engine.resolve(uid)]));
    },
    updateType: async (id, x) => {
      const t = engine.view;
      const { list_id, preferred_product_id, ...rest } = x;
      const data: ActionData['type.update'] = { ...rest };
      if (list_id !== undefined) data.list_uid = list_id == null ? null : uidFor(t, 'lists', list_id);
      if (preferred_product_id !== undefined)
        data.preferred_product_uid = preferred_product_id == null ? null : uidFor(t, 'products', preferred_product_id);
      const uid = await queue('type.update', data, uidFor(t, 'types', id));
      return after((v) => typeDetail(v, v.types[uid]));
    },
    deleteType: async (id) => {
      await queue('type.delete', {}, uidFor(engine.view, 'types', id));
    },
    typeProducts: (typeId) =>
      local(
        (t) => {
          const uid = uidFor(t, 'types', typeId);
          return Object.values(t.products).filter((p) => p.type_uid === uid).sort(byName).map((p) => productOut(t, p));
        },
        () => online.typeProducts(typeId),
      ),
    untypedProducts: () =>
      local((t) => Object.values(t.products).filter((p) => !p.type_uid).sort(byName).map((p) => productOut(t, p)), online.untypedProducts),
    typeSuggestions: online.typeSuggestions,
    assignTypes: thenSync(online.assignTypes),

    // Categories: read and changed offline, like item types.
    categoryRows: (withHidden = false) =>
      local(
        (t) =>
          Object.values(t.categories)
            .filter((c) => withHidden || !c.hidden)
            .sort(byPosition)
            .map((c) => categoryOut(t, c)),
        () => online.categoryRows(withHidden),
      ),
    createCategory: async (c) => {
      const uid = await queue('category.create', c);
      return after((v) => categoryOut(v, v.categories[engine.resolve(uid)]));
    },
    updateCategory: async (id, c) => {
      const uid = await queue('category.update', c, uidFor(engine.view, 'categories', id));
      return after((v) => categoryOut(v, v.categories[uid]));
    },
    orderCategories: async (ids) => {
      const t = engine.view;
      const rows = Object.values(t.categories).sort(byPosition);
      const first = [...new Set(ids)].map((id) => uidFor(t, 'categories', id));
      const ordered = [...first, ...rows.map((c) => c.uid).filter((u) => !first.includes(u))];
      for (const [pos, uid] of ordered.entries()) if (t.categories[uid].position !== pos) await queue('category.update', { position: pos }, uid);
      return after((v) => ordered.map((u) => categoryOut(v, v.categories[u])));
    },
    deleteCategory: async (id, intoId) => {
      const t = engine.view;
      await queue('category.delete', { into_uid: intoId ? uidFor(t, 'categories', intoId) : null }, uidFor(t, 'categories', id));
    },
  };
}
