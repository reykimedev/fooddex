import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bestLevel, matchLevel, productLook, rankSearch, sortBySearch, typeLook } from './search.ts';

const look = (names: string[], extra: { other?: string[]; deep?: string[]; favourite?: boolean; have?: boolean } = {}) =>
  ({ names, name: names[0], ...extra });

test('match levels: exact, starts, word starts, contains, other fields, deep fields', () => {
  assert.equal(matchLevel(look(['Milk']), 'milk'), 0);
  assert.equal(matchLevel(look(['Milk chocolate']), 'milk'), 1);
  assert.equal(matchLevel(look(['Whole milk 1 l']), 'milk'), 2);
  assert.equal(matchLevel(look(['Low-fat milk']), 'milk'), 2);
  assert.equal(matchLevel(look(['Buttermilk']), 'milk'), 3);
  assert.equal(matchLevel(look(['Drink'], { other: ['Milkman'] }), 'milk'), 4);
  assert.equal(matchLevel(look(['Chocolate'], { deep: ['sugar, milk powder'] }), 'milk'), 5);
  assert.equal(matchLevel(look(['Bread']), 'milk'), null);
  assert.equal(matchLevel(look(['Bread']), '  '), 0);
});

test('a translation counts as a name, accents and case are ignored', () => {
  assert.equal(matchLevel(look(['Milch', 'Milk']), 'milk'), 0);
  assert.equal(matchLevel(look(['Käse', 'Cheese']), 'kase'), 0);
  assert.equal(matchLevel(look(['Crème fraîche']), 'CREME'), 1);
});

test('every word of a search must match, in any order', () => {
  assert.equal(matchLevel(look(['Whole milk 1 l']), 'whole milk'), 1);
  assert.equal(matchLevel(look(['Whole milk 1 l']), 'milk whole'), 3);
  assert.equal(matchLevel(look(['Milk'], { other: ['Emmi'] }), 'emmi milk'), 4);
  assert.equal(matchLevel(look(['Milk']), 'oat milk'), null);
});

test('ranking: level first, then favourites, then what is at home, then A to Z', () => {
  const rows = [
    look(['Buttermilk'], { favourite: true }), look(['Milk shake']), look(['Milk bread'], { have: true }),
    look(['Milk']), look(['Almond milk'], { favourite: true }), look(['Bread']),
  ];
  assert.deepEqual(rankSearch(rows, 'milk', (x) => x).map((x) => x.name), ['Milk', 'Milk bread', 'Milk shake', 'Almond milk', 'Buttermilk']);
  assert.deepEqual(rankSearch(rows, 'milk', (x) => x, 2).map((x) => x.name), ['Milk', 'Milk bread']);
  assert.equal(rankSearch(rows, '', (x) => x).length, rows.length);
});

test('sortBySearch keeps rows it cannot place, bestLevel finds the best in a group', () => {
  const rows = [look(['Bread']), look(['Butter']), look(['Peanut butter'])];
  assert.deepEqual(sortBySearch(rows, 'butter', (x) => x).map((x) => x.name), ['Butter', 'Peanut butter', 'Bread']);
  assert.equal(bestLevel(rows, 'butter', (x) => x), 0);
  assert.equal(bestLevel(rows, 'milk', (x) => x), Infinity);
});

test('items and products: both names of an item, a product by its item names and brand', () => {
  assert.equal(matchLevel(typeLook({ name_de: 'Milch', name_en: 'Milk' }, 'Milk'), 'milch'), 0);
  assert.equal(matchLevel(typeLook({ name_de: 'Essig', name_en: 'Vinegar', tags: ['Cleaning'] }, 'Vinegar'), 'clean'), 4);
  const p = { name: 'Vollmilch 1 l', brand: 'Emmi', type_name_de: 'Milch', type_name_en: 'Milk', category: 'Dairy', details: { ingredients: 'Milk' } };
  assert.equal(matchLevel(productLook(p), 'milk'), 0);
  assert.equal(matchLevel(productLook(p), 'emmi'), 4);
  assert.equal(matchLevel(productLook(p), 'dairy'), 5);
});

test('another name finds an item as well as its own, a tag comes after', () => {
  const sauce = { name_de: 'Tomatensauce', name_en: 'Pasta sauce', aliases: ['Tomato sauce'], catalog_tags: [{ key: 'sauces', en: 'Sauces', de: 'Saucen' }] };
  assert.equal(matchLevel(typeLook(sauce, 'Pasta sauce'), 'tomato sauce'), 0);
  assert.equal(matchLevel(typeLook(sauce, 'Pasta sauce'), 'saucen'), 4);
});
