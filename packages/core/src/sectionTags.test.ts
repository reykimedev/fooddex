import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyTables, type EntryRow, type TypeRow } from './sync/rows.ts';
import { sortEntries } from './sync/sorting.ts';

// A section holding a tag takes the items with that tag (#270), after placements and frozen, before categories.

const type = (uid: string, tags: string[]): TypeRow =>
  ({ uid, key: null, name_de: uid, name_en: uid, category: 'Dairy', icon: null, colour: null, off_tags: [], tags, form: null, min_stock: 0,
    auto_list: false, list_uid: null, preferred_product_uid: null, hidden: false }) as TypeRow;
const entry = (id: number, name: string, extra: Partial<EntryRow> = {}): EntryRow => ({
  uid: `e${id}`, id, list_uid: 'l', product_uid: null, chain_uid: null, name, note: '', category: 'Dairy', done: false, reason: 'manual', ...extra,
});

function store() {
  const t = emptyTables();
  t.chains.migros = { uid: 'migros', name: 'Migros', colour: 'butter' };
  t.stores.bahnhof = { uid: 'bahnhof', chain_uid: 'migros', name: 'Bahnhof', own_aisles: false, latitude: null, longitude: null };
  const aisle = (uid: string, position: number, categories: string[], tags: string[]) =>
    (t.aisles[uid] = { uid, chain_uid: 'migros', store_uid: null, name: uid, position, categories, tags });
  aisle('Dairy', 0, ['Dairy'], []);
  aisle('Grill', 1, [], ['BBQ']);
  aisle('Frozen', 2, ['Frozen'], []);
  t.types.cervelat = type('cervelat', ['bbq']);
  t.types.yoghurt = type('yoghurt', []);
  return t;
}

test('an item whose tag a section holds goes there, not to its category', () => {
  const t = store();
  const groups = sortEntries(t, [entry(1, 'Cervelat', { type_uid: 'cervelat' }), entry(2, 'Yoghurt', { type_uid: 'yoghurt' })], t.stores.bahnhof);
  assert.deepEqual(groups.map((g) => [g.title, g.entries.map((e) => e.name)]), [['Dairy', ['Yoghurt']], ['Grill', ['Cervelat']]]);
});

test('placement and frozen still come before the tag', () => {
  const t = store();
  t.placements.p = { uid: 'p', chain_uid: 'migros', store_uid: null, item: 'cervelat', aisle_name: 'Dairy' };
  const groups = sortEntries(t, [entry(1, 'Cervelat', { type_uid: 'cervelat' }), entry(2, 'Frozen cevapcici', { type_uid: 'cervelat', form: 'frozen' })], t.stores.bahnhof);
  assert.deepEqual(groups.map((g) => [g.title, g.entries.map((e) => e.name)]), [['Dairy', ['Cervelat']], ['Frozen', ['Frozen cevapcici']]]);
});
