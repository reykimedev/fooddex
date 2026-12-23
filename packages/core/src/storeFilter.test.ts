import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterChains, filterStores } from './storeFilter.ts';
import type { Chain, Store } from './types.ts';

const store = (id: number, name: string, lat: number | null = null, address: string | null = null): Store =>
  ({ id, chain_id: 1, chain_name: null, name, label: name, own_aisles: false, latitude: lat, longitude: lat == null ? null : 8.54, address });
const chain = (id: number, name: string, stores: Store[], builtin_key: string | null = null): Chain =>
  ({ id, name, colour: 'mint', stores, builtin_key, kind: 'supermarket', website: null, new_layout: false });

const chains = [
  chain(1, 'Migros', [store(10, 'Migros Altstadt', 47.37, 'Limmatquai 1, Zürich'), store(11, 'Migros Bern', 46.95)], 'migros'),
  chain(2, 'Coop', [], 'coop'),
  chain(3, 'Hofladen Müller', []),
];

test('search matches chains, branches and addresses, ignoring accents', () => {
  assert.deepEqual(filterChains(chains, { q: 'coop' }).map((c) => c.name), ['Coop']);
  const altstadt = filterChains(chains, { q: 'altstadt' });
  assert.deepEqual(altstadt.map((c) => c.stores.map((s) => s.name)), [['Migros Altstadt']]);
  assert.deepEqual(filterChains(chains, { q: 'zurich' })[0].stores.map((s) => s.id), [10]);
  assert.deepEqual(filterChains(chains, { q: 'muller' }).map((c) => c.id), [3]);
  assert.equal(filterChains(chains, { q: 'migros' })[0].stores.length, 2);
});

test('mine, built-in and nearby', () => {
  assert.deepEqual(filterChains(chains, { show: 'mine' }).map((c) => c.id), [1, 3]);
  assert.deepEqual(filterChains(chains, { show: 'builtin' }).map((c) => c.id), [1, 2]);
  const zurich = { latitude: 47.371, longitude: 8.54 };
  assert.deepEqual(filterChains(chains, { show: 'nearby', here: zurich }).map((c) => c.stores.map((s) => s.id)), [[10]]);
  assert.deepEqual(filterChains(chains, { show: 'nearby', here: null }), []);
  assert.deepEqual(filterStores([store(20, 'Bäckerei', 47.371)], { show: 'nearby', here: zurich }).map((s) => s.id), [20]);
  assert.deepEqual(filterStores([store(20, 'Bäckerei')], { q: 'backerei' }).map((s) => s.id), [20]);
});
