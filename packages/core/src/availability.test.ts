import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyLocal, type Action } from './sync/actions.ts';
import { fresh, verdict, where } from './sync/availability.ts';
import { emptyTables, removeRow, type EntryRow, type ProductRow, type Tables } from './sync/rows.ts';
import { sortEntries } from './sync/sorting.ts';

const LIST = 'list';

function shops(): Tables {
  const t = emptyTables();
  t.lists[LIST] = { uid: LIST, name: 'Groceries', position: 0, auto_store: true, store_uids: [] };
  t.chains.migros = { uid: 'migros', name: 'Migros', colour: 'butter' };
  t.chains.coop = { uid: 'coop', name: 'Coop', colour: 'rose' };
  t.chains.denner = { uid: 'denner', name: 'Denner', colour: 'grey' };
  t.stores.bahnhof = { uid: 'bahnhof', chain_uid: 'migros', name: 'Bahnhof', own_aisles: false, latitude: null, longitude: null };
  t.stores.city = { uid: 'city', chain_uid: 'coop', name: 'City', own_aisles: false, latitude: null, longitude: null };
  for (const c of ['migros', 'coop']) {
    t.aisles[`dairy-${c}`] = { uid: `dairy-${c}`, chain_uid: c, store_uid: null, name: 'Dairy', position: 0, categories: ['Dairy'] };
  }
  t.brands.naturaplan = { uid: 'naturaplan', name: 'Naturaplan', off_tag: 'naturaplan', builtin_key: 'naturaplan' };
  return t;
}

const product = (uid: string, extra: Partial<ProductRow> = {}): ProductRow => ({
  uid, name: uid, barcode: null, brand: null, category: 'Dairy', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual', ...extra,
});
const entry = (id: number, name: string, extra: Partial<EntryRow> = {}): EntryRow => ({
  uid: `e${id}`, id, list_uid: LIST, product_uid: null, chain_uid: null, name, note: '', category: 'Dairy', done: false, reason: 'manual', ...extra,
});
const rule = (uid: string, r: Partial<Tables['rules'][string]>) =>
  ({ uid, chain_uid: null, store_uid: null, kind: 'only', brand_uid: null, product_uid: null, type_uid: null, item: null, off_tag: null, ...r }) as Tables['rules'][string];

test('a brand sold only at Coop and Denner waits at the end at Migros', () => {
  const t = shops();
  t.products.joghurt = product('joghurt', { brand_uid: 'naturaplan' });
  t.rules.r1 = rule('r1', { chain_uid: 'coop', brand_uid: 'naturaplan' });
  t.rules.r2 = rule('r2', { chain_uid: 'denner', brand_uid: 'naturaplan' });
  const entries = [entry(1, 'Joghurt', { product_uid: 'joghurt' }), entry(2, 'Milk')];
  const atMigros = sortEntries(t, entries, t.stores.bahnhof);
  assert.deepEqual(atMigros.map((g) => [g.title, g.away, g.where]), [['Dairy', null, []], ['Coop, Denner', 'elsewhere', ['Coop', 'Denner']]]);
  assert.equal(atMigros[1].only_at, 'Coop, Denner');
  assert.deepEqual(sortEntries(t, entries, t.stores.city).map((g) => g.entries.length), [2]);
  // One product can be sold anywhere, whatever its brand says.
  t.products.joghurt = { ...t.products.joghurt, sold_anywhere: true };
  assert.deepEqual(sortEntries(t, entries, t.stores.bahnhof).map((g) => g.title), ['Dairy']);
});

test('the entry\'s own "only at" beats its product and brand', () => {
  const t = shops();
  t.products.joghurt = product('joghurt', { brand_uid: 'naturaplan' });
  t.rules.r1 = rule('r1', { chain_uid: 'coop', brand_uid: 'naturaplan' });
  const e = entry(1, 'Joghurt', { product_uid: 'joghurt', chain_uid: 'migros' });
  assert.equal(verdict(where(t, e), t.stores.bahnhof), null);
  assert.equal(verdict(where(t, e), t.stores.city), 'elsewhere');
});

test('never at a chain by category, never at a branch, and out of stock today', () => {
  const t = shops();
  t.products.lager = product('lager', { off_categories: ['en:beverages', 'en:beers'] });
  t.rules.beer = rule('beer', { chain_uid: 'migros', kind: 'never', off_tag: 'en:beers' });
  t.rules.oat = rule('oat', { store_uid: 'city', kind: 'never', item: 'oat milk' });
  t.rules.quark = rule('quark', { store_uid: 'bahnhof', kind: 'out_today', item: 'quark', created_at: new Date().toISOString() });
  const entries = [entry(1, 'Lager', { product_uid: 'lager' }), entry(2, 'Oat  Milk'), entry(3, 'Quark')];
  assert.deepEqual(
    sortEntries(t, entries, t.stores.bahnhof).map((g) => [g.title, g.away, g.entries.map((x) => x.name)]),
    [['Dairy', null, ['Oat  Milk']], ['Not at this branch', 'never_here', ['Lager']], ['Out of stock today', 'out_today', ['Quark']]],
  );
  assert.deepEqual(sortEntries(t, entries, t.stores.city).map((g) => g.away), [null, 'never_here']);
  const old = new Date(Date.now() - 13 * 3600_000).toISOString().replace('Z', '+00:00');
  assert.equal(fresh({ ...t.rules.quark, created_at: old }), false);
  assert.equal(fresh({ ...t.rules.quark, created_at: undefined }), true);
});

test('only at one branch', () => {
  const t = shops();
  t.rules.r = rule('r', { store_uid: 'bahnhof', item: 'birchermüesli' });
  const e = entry(1, 'Birchermüesli');
  assert.equal(verdict(where(t, e), t.stores.bahnhof), null);
  assert.deepEqual(sortEntries(t, [e], t.stores.city).map((g) => [g.title, g.away]), [['Migros Bahnhof', 'elsewhere']]);
});

test('"not here" offline: rule.create and rule.delete apply on the phone, deleting a branch takes its rules', () => {
  const t = shops();
  const a: Action<'rule.create'> = { id: 'a1', type: 'rule.create', uid: 'new', data: { store_uid: 'bahnhof', kind: 'out_today', item: 'Oat  Milk' }, at: '' };
  applyLocal(t, a, {});
  assert.equal(t.rules.new.item, 'oat milk');
  assert.equal(verdict(where(t, entry(1, 'oat milk')), t.stores.bahnhof), 'out_today');
  applyLocal(t, { id: 'a2', type: 'rule.delete', uid: 'new', data: {}, at: '' }, {});
  assert.deepEqual(t.rules, {});
  applyLocal(t, { ...a, id: 'a3', uid: 'again' }, {});
  removeRow(t, 'stores', 'bahnhof');
  assert.deepEqual(t.rules, {});
  // Ticking off in a branch sends the store along, but it is not kept on the entry.
  t.entries.e1 = entry(1, 'Milk');
  applyLocal(t, { id: 'a4', type: 'entry.update', uid: 'e1', data: { done: true, store_uid: 'city' }, at: '' }, {});
  assert.equal(t.entries.e1.done, true);
  assert.equal('store_uid' in t.entries.e1, false);
});
