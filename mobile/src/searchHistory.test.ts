/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forgetRemembered, type Keep } from './remember.ts';
import { addSearch, changeSearches, loadSearches, removeSearch, SEARCH_HISTORY_MAX, type SearchEntry } from './searchHistory.ts';

const memory = (): Keep & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => { data.set(k, v); },
    remove: async (k) => { data.delete(k); },
  };
};

test('newest first, a search made again moves to the top once, any case', () => {
  let list: SearchEntry[] = [];
  list = addSearch(list, 'Milk', 0);
  list = addSearch(list, 'pasta', 100_000);
  list = addSearch(list, ' milk ', 200_000);
  assert.deepEqual(list, [{ q: 'milk', at: 200_000 }, { q: 'pasta', at: 100_000 }]);
});

test('a search that grew from the last one takes its place, a later one does not', () => {
  let list: SearchEntry[] = [];
  list = addSearch(list, 'mil', 0);
  list = addSearch(list, 'milk', 2_000);
  assert.deepEqual(list.map((e) => e.q), ['milk']);
  list = addSearch(list, 'milk bread', 10 * 60_000);
  assert.deepEqual(list.map((e) => e.q), ['milk bread', 'milk']);
});

test('too short is not kept, and only the last ones are', () => {
  assert.deepEqual(addSearch([], ' a ', 0), []);
  let list: SearchEntry[] = [];
  for (let i = 0; i < SEARCH_HISTORY_MAX + 3; i++) list = addSearch(list, `word ${i}`, i * 120_000);
  assert.equal(list.length, SEARCH_HISTORY_MAX);
  assert.equal(list[0].q, `word ${SEARCH_HISTORY_MAX + 2}`);
});

test('one search can be forgotten', () => {
  assert.deepEqual(removeSearch([{ q: 'milk', at: 1 }, { q: 'eggs', at: 0 }], 'milk'), [{ q: 'eggs', at: 0 }]);
});

test('each field keeps its own, saved, loaded, and forgotten at sign-out', async () => {
  const keep = memory();
  await changeSearches(keep, 'search', (l) => addSearch(l, 'milk', 1));
  await changeSearches(keep, 'catalog', (l) => addSearch(l, 'vegan', 2));
  assert.deepEqual(await loadSearches(keep), { search: [{ q: 'milk', at: 1 }], catalog: [{ q: 'vegan', at: 2 }] });
  await forgetRemembered(keep);
  assert.deepEqual(await loadSearches(keep), {});
});

test('a broken copy loads as empty', async () => {
  const keep = memory();
  keep.data.set('remembered.searches', '{not json');
  assert.deepEqual(await loadSearches(keep), {});
  keep.data.set('remembered.searches', JSON.stringify([1, 2]));
  assert.deepEqual(await loadSearches(keep), {});
  keep.data.set('remembered.searches', JSON.stringify({ search: [{ q: 1 }, { q: 'milk', at: 1 }], catalog: 'x' }));
  assert.deepEqual(await loadSearches(keep), { search: [{ q: 'milk', at: 1 }] });
});
