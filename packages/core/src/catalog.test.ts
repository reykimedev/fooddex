import assert from 'node:assert/strict';
import { test } from 'node:test';
import { productGroups, productTypeName } from './catalog.ts';
import { Product } from './types.ts';

const product = (id: number, name: string, category: string, type?: [string, string]) =>
  Product.parse({
    id, name, barcode: null, brand: null, category, icon: null, colour: null, image_url: null, min_stock: 0, list_id: null,
    auto_list: false, source: 'manual', in_stock: 0, type_id: type ? id * 10 : null, type_name_de: type?.[0] ?? null, type_name_en: type?.[1] ?? null,
  });

test('products group by category in the household order, unknown ones last', () => {
  const groups = productGroups(
    [product(1, 'Senf mild', 'Sauces'), product(2, 'Vollmilch', 'Dairy'), product(3, 'Butter', 'Dairy'), product(4, 'Seife', 'Bathroom')],
    ['Dairy', 'Sauces'],
  );
  assert.deepEqual(groups.map((g) => g.category), ['Dairy', 'Sauces', 'Bathroom']);
  assert.deepEqual(groups[0].products.map((p) => p.name), ['Butter', 'Vollmilch']);
});

test('without an order, categories sort by name', () => {
  assert.deepEqual(productGroups([product(1, 'a', 'Sauces'), product(2, 'b', 'Dairy')]).map((g) => g.category), ['Dairy', 'Sauces']);
  assert.deepEqual(productGroups([]), []);
});

test('a product names its item in the app language', () => {
  assert.equal(productTypeName(product(1, 'Vollmilch', 'Dairy', ['Milch', 'Milk']), 'de-CH'), 'Milch');
  assert.equal(productTypeName(product(1, 'Vollmilch', 'Dairy', ['Milch', 'Milk']), 'en'), 'Milk');
  assert.equal(productTypeName(product(1, 'Seife', 'Bathroom'), 'en'), null);
});
