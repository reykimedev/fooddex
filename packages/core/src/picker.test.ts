import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameRank, pickerRows } from './picker.ts';
import type { ItemType, Product } from './types.ts';

test('name ranks', () => {
  assert.equal(nameRank('Milk', 'milk'), 0);
  assert.equal(nameRank('Milk chocolate', 'milk'), 1);
  assert.equal(nameRank('Whole milk 1 l', 'milk'), 2);
  assert.equal(nameRank('Buttermilk', 'milk'), 3);
});

test('items before products at the same rank, best match first', () => {
  const type = (id: number, en: string) => ({ id, name_de: en, name_en: en, category: 'Dairy', icon: null, colour: null }) as unknown as ItemType;
  const product = (id: number, name: string) => ({ id, name, brand: 'Emmi', category: 'Dairy', icon: null, colour: 'rose' }) as unknown as Product;
  const rows = pickerRows([type(1, 'Buttermilk'), type(2, 'Milk')], [product(5, 'Milk'), product(6, 'Whole milk 1 l')], 'milk', 'en');
  assert.deepEqual(rows.map((r) => r.key), ['t2', 'p5', 'p6', 't1']);
  assert.equal(rows[0].icon, 'milk');
  assert.equal(rows[0].colour, 'sky');
  assert.equal(rows[1].colour, 'rose');
  assert.equal(rows[1].sub, 'Emmi · Dairy');
});
