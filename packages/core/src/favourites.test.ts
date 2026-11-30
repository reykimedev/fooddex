import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryStorage, SyncEngine, type PullResponse, type SyncTransport } from './sync/engine.ts';
import { createOfflineClient } from './sync/local.ts';
import { emptyTables, type Tables } from './sync/rows.ts';
import { Overview } from './types.ts';

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

/** The household as pulled once; pushes are refused, so everything stays in the phone's copy. */
function household(): Tables {
  const t = emptyTables();
  t.lists.l = { uid: 'l', id: 1, name: 'Groceries', position: 0, auto_store: true, store_uids: [] };
  t.places.p = { uid: 'p', id: 7, name: 'Fridge', kind: 'place', parent_uid: null, icon: 'milk', colour: 'sky', label_code: null, check_every_days: null, last_checked_at: null, position: 0 };
  t.types.eggs = { uid: 'eggs', id: 4, key: 'eggs', name_de: 'Eier', name_en: 'Eggs', category: 'Dairy', icon: 'egg', colour: null, off_tags: [], form: null, min_stock: 0, auto_list: true, list_uid: null, preferred_product_uid: null, hidden: false };
  t.products.farm = { uid: 'farm', id: 5, name: 'Farm eggs 6', barcode: null, brand: null, category: 'Dairy', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual', type_uid: 'eggs' };
  t.products.redbull = { uid: 'redbull', id: 6, name: 'Energy drink', barcode: null, brand: 'Sample', category: 'Drinks', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
  t.stock.s = { uid: 's', id: 9, product_uid: 'farm', place_uid: 'p', quantity: 4, unit: 'pcs', expires_on: null, opened_on: null };
  return t;
}

async function offline() {
  const tables = household();
  let pulled = false;
  const transport: SyncTransport = {
    pull: async (): Promise<PullResponse> => {
      if (pulled) throw new TypeError('Network request failed');
      pulled = true;
      return { cursor: 1, reset: true, changes: Object.fromEntries(Object.entries(tables).map(([k, rows]) => [k, Object.values(rows)])), deleted: [] };
    },
    push: async (actions) => {
      if (actions.length) throw new TypeError('Network request failed');
      return { results: [], cursor: 1 };
    },
  };
  const engine = new SyncEngine({ storage: memoryStorage(), transport, newUid: uid });
  const unreachable = new Proxy({}, { get: () => () => Promise.reject(new TypeError('Network request failed')) });
  const api = createOfflineClient(unreachable as never, engine, { today: () => new Date('2026-11-30T10:00:00Z') });
  await engine.sync();
  return api;
}

test('an older server without favourites still reads', () => {
  const o = Overview.parse({ item_count: 0, use_soon: [], low_stock: [], open_list_entries: 0 });
  assert.deepEqual(o.favourites, []);
});

test('starring offline: favourites show on the overview with what is at home and the list', async () => {
  const api = await offline();
  assert.deepEqual((await api.overview()).favourites, []);
  assert.equal((await api.product(6)).favourite, false);

  assert.equal((await api.updateType(4, { favourite: true })).favourite, true);
  assert.equal((await api.updateProduct(6, { favourite: true })).favourite, true);
  let favs = (await api.overview()).favourites;
  assert.deepEqual(favs.map((f) => [f.kind, f.id, f.name_en, f.in_stock, f.on_list]), [
    ['type', 4, 'Eggs', 4, false],
    ['product', 6, 'Energy drink', 0, false],
  ]);

  // An exact product of the item on the list counts for the item.
  await api.addEntry(1, { name: 'Farm eggs 6', category: 'Dairy', product_id: 5 });
  favs = (await api.overview()).favourites;
  assert.equal(favs.find((f) => f.kind === 'type')?.on_list, true);
  assert.equal(favs.find((f) => f.kind === 'product')?.on_list, false);

  await api.updateProduct(6, { favourite: false });
  assert.deepEqual((await api.overview()).favourites.map((f) => f.kind), ['type']);
});
