import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browseByCategory, categoryLook, collator, entryLook, searchProducts } from './listLook.ts';

const cats = [
  { key: 'Dairy', name_de: 'Milchprodukte', name_en: 'Dairy', colour: null, icon: 'milk' },
  { key: 'Snacks', name_de: 'Snacks', name_en: 'Snacks', colour: 'rose' as const, icon: null },
  { key: 'Fruit and veg', name_de: 'Früchte und Gemüse', name_en: 'Fruit and veg', colour: null, icon: null },
];
const entry = (over: Partial<{ name: string; category: string; product_id: number | null; type_id: number | null }>) =>
  ({ name: 'Thing', category: 'Other', product_id: null, type_id: null, ...over });

test('category colour: the household row wins over the built-in one', () => {
  assert.equal(categoryLook(cats, 'Snacks'), 'rose');
  assert.equal(categoryLook(cats, 'Dairy'), 'sky');
  assert.equal(categoryLook([], 'Unknown'), 'grey');
});

test('entry look: product, then item, then category', () => {
  const products = [{ id: 1, category: 'Dairy', colour: 'butter' as const, icon: 'cheese' }];
  const types = [{ id: 7, category: 'Fruit and veg', colour: null, icon: 'apple' }];
  assert.deepEqual(entryLook(entry({ name: 'Gruyère', category: 'Dairy', product_id: 1, type_id: 7 }), { products, types, categories: cats }),
    { colour: 'butter', icon: 'cheese' });
  // No own colour on the item: its category's colour.
  assert.deepEqual(entryLook(entry({ name: 'Apples', type_id: 7 }), { products, types, categories: cats }), { colour: 'mint', icon: 'apple' });
  // An "Other" entry of a product in Snacks takes the Snacks colour of this household.
  assert.equal(entryLook(entry({ name: 'Crisps', product_id: 2 }), { products: [{ id: 2, category: 'Snacks', colour: null, icon: null }], categories: cats }).colour, 'rose');
  // Nothing known: grey, the name's icon.
  assert.deepEqual(entryLook(entry({ name: 'Milch' }), {}), { colour: 'grey', icon: 'milk' });
});

test('one shared compare per language, sorting as the language does', () => {
  assert.equal(collator('de'), collator('de'));
  assert.deepEqual(['Zwiebeln', 'Äpfel', 'Birnen'].sort(collator('de')), ['Äpfel', 'Birnen', 'Zwiebeln']);
});

test('product search: name or item name in either language, then brand, best match first', () => {
  const p = (id: number, name: string, brand: string | null = null, type_name_en: string | null = null) =>
    ({ id, name, brand, type_name_de: null, type_name_en });
  const products = [p(1, 'Vollmilch', 'Emmi'), p(2, 'Milchschokolade'), p(3, 'Drink', null, 'Milk'), p(4, 'Bread', 'Milano')];
  // Names (and item names) that start with it, A to Z; then a name containing it; then the brand.
  assert.deepEqual(searchProducts(products, 'mil').map((x) => x.id), [3, 2, 1, 4]);
  assert.deepEqual(searchProducts(products, 'emmi').map((x) => x.id), [1]);
  assert.deepEqual(searchProducts(products, '  '), []);
  assert.equal(searchProducts(products, 'mil', 2).length, 2);
});

test('browse by category: household order, names sorted, query filters, empty rows left out', () => {
  const items = [
    { id: 1, category: 'Dairy', name_de: 'Vollmilch', name_en: 'Whole milk' },
    { id: 2, category: 'Dairy', name_de: 'Butter', name_en: 'Butter' },
    { id: 3, category: 'Snacks', name_de: 'Milchschokolade', name_en: 'Milk chocolate' },
    { id: 4, category: 'Fruit and veg', name_de: 'Äpfel', name_en: 'Apples' },
    { id: 5, category: 'Made up', name_de: 'Hirse', name_en: 'Millet' },
  ];
  const all = browseByCategory(items, cats, '', 'en');
  assert.deepEqual(all.map((g) => g.key), ['Dairy', 'Snacks', 'Fruit and veg', 'Made up']);
  assert.deepEqual(all[0].items.map((x) => x.id), [2, 1]);
  assert.equal(all[0].colour, 'sky');
  const milk = browseByCategory(items, cats, 'mil', 'de');
  assert.deepEqual(milk.map((g) => [g.name, g.items.length]), [['Milchprodukte', 1], ['Snacks', 1], ['Made up', 1]]);
});
