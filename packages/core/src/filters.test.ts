import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterProducts, filterTypesByTag, householdTags, mainTag, parseQuery, searchWords, tagChips, tidyTags } from './filters.ts';
import { Product } from './types.ts';

const product = (id: number, name: string, more: Partial<Record<string, unknown>> = {}) =>
  Product.parse({
    id, name, barcode: null, brand: null, category: 'Other', icon: null, colour: null, image_url: null, min_stock: 0, list_id: null,
    auto_list: false, source: 'off', in_stock: 0, type_id: null, ...more,
  });

const nutella = product(1, 'Nutella', { allergens: ['en:milk', 'en:nuts'], labels: [], details: { ingredients: 'Zucker, Palmöl, Haselnüsse 13%, Magermilchpulver' } });
const tofu = product(2, 'Tofu natur', { labels: ['en:organic', 'en:vegan'], allergens: ['en:soybeans'], details: { ingredients: 'Sojabohnen, Wasser' } });
const crackers = product(3, 'Crackers', { allergens: ['en:gluten'], traces: ['en:nuts'], details: { ingredients: 'Weizenmehl, Salz' } });
const vinegar = product(4, 'Essig hell', { type_id: 40, type_name_en: 'Vinegar', type_name_de: 'Essig', source: 'manual' });
const all = [nutella, tofu, crackers, vinegar];
const names = (list: Product[]) => list.map((p) => p.name);
const tagsOf = (id: number) => (id === 40 ? ['Cleaning'] : []);

test('search finds ingredients, allergens and labels in both languages', () => {
  assert.deepEqual(names(filterProducts(all, { q: 'haselnusse' })), ['Nutella']);
  assert.deepEqual(names(filterProducts(all, { q: 'Nüsse' })), ['Nutella']);
  assert.deepEqual(names(filterProducts(all, { q: 'vegan' })), ['Tofu natur']);
  assert.deepEqual(names(filterProducts(all, { q: 'bio tofu' })), ['Tofu natur']);
  assert.deepEqual(names(filterProducts(all, { q: 'cleaning' }, tagsOf)), ['Essig hell']);
});

test('"no nuts" leaves out nuts, traces of them and products we know nothing about', () => {
  assert.deepEqual(parseQuery('ohne Nüsse vegan'), { words: ['vegan'], not: ['nusse'] });
  assert.deepEqual(parseQuery('-milk tofu'), { words: ['tofu'], not: ['milk'] });
  assert.deepEqual(names(filterProducts(all, { q: 'no nuts' })), ['Tofu natur']);
  assert.deepEqual(names(filterProducts(all, { without: ['en:nuts'] })), ['Tofu natur']);
  assert.deepEqual(names(filterProducts(all, { q: 'ohne Nüsse' })), ['Tofu natur']);
  assert.deepEqual(names(filterProducts(all, { q: 'ohne Erdnüsse' })), ['Nutella', 'Tofu natur', 'Crackers']);
});

test('label, allergen and tag filters add up', () => {
  assert.deepEqual(names(filterProducts(all, { labels: ['vegan', 'organic'] })), ['Tofu natur']);
  assert.deepEqual(names(filterProducts(all, { labels: ['vegan'], without: ['en:soybeans'] })), []);
  assert.deepEqual(names(filterProducts(all, { tag: 'cleaning' }, tagsOf)), ['Essig hell']);
});

test('household tags: trimmed, each once, sorted', () => {
  assert.deepEqual(tidyTags([' BBQ ', 'bbq', 'Salad  dressing', '']), ['BBQ', 'Salad dressing']);
  const types = [{ tags: ['Raclette', 'BBQ'] }, { tags: ['bbq', 'Cleaning'] }, {}];
  assert.deepEqual(householdTags(types), ['BBQ', 'Cleaning', 'Raclette']);
  assert.equal(filterTypesByTag(types, 'BBQ').length, 2);
  assert.equal(filterTypesByTag(types, null).length, 3);
});

test('starter tags: main tag, chips in the app language, filter in either', () => {
  const pasta = { key: 'pasta', en: 'Pasta', de: 'Teigwaren' };
  const spices = { key: 'spices', en: 'Spices', de: 'Gewürze' };
  const types = [
    { catalog_tags: [pasta], aliases: ['Nudeln'] },
    { catalog_tags: [pasta] },
    { catalog_tags: [{ key: 'salt', en: 'Salt', de: 'Salz' }, spices], tags: ['Raclette'] },
  ];
  assert.equal(mainTag(types[0], 'de'), 'Teigwaren');
  assert.equal(mainTag({}, 'en'), null);
  assert.deepEqual(tagChips(types, 'de'), ['Raclette', 'Teigwaren', 'Gewürze', 'Salz']);
  assert.equal(filterTypesByTag(types, 'pasta').length, 2);
  assert.equal(filterTypesByTag(types, 'Gewürze').length, 1);
  assert.ok(searchWords(types[0]).includes('Nudeln'));
});
