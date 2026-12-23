import assert from 'node:assert/strict';
import { test } from 'node:test';
import { oneMore, sameEntry } from './addAgain.ts';

const entry = (id: number, name: string, more: Partial<{ product_id: number; type_id: number; done: boolean }> = {}) =>
  ({ id, name, product_id: null, type_id: null, done: false, ...more });

test('the same item is found in either language, and one still to buy wins over a bought one', () => {
  const entries = [entry(1, 'Milk', { type_id: 7, done: true }), entry(2, 'Milch', { type_id: 7 }), entry(3, 'Bread')];
  assert.equal(sameEntry(entries, { name: 'Milk', type_id: 7 })?.id, 2);
  assert.equal(sameEntry(entries, { name: ' bread ', type_id: 9 })?.id, 3);
  assert.equal(sameEntry(entries, { name: 'Butter' }), undefined);
});

test('an exact product only matches itself', () => {
  const entries = [entry(1, 'Mustard', { type_id: 4 }), entry(2, 'Mustard', { type_id: 4, product_id: 11 })];
  assert.equal(sameEntry(entries, { name: 'Mustard', product_id: 11 })?.id, 2);
  assert.equal(sameEntry(entries, { name: 'Mustard', product_id: 12 }), undefined);
});

test('adding again counts up', () => {
  assert.deepEqual(oneMore({ amount: null, unit: null }, { name: 'Milk' }), { amount: 2, unit: 'pcs' });
  assert.deepEqual(oneMore({ amount: 2, unit: 'pack' }, { name: 'Milk' }), { amount: 3, unit: 'pack' });
  assert.deepEqual(oneMore({ amount: 500, unit: 'g' }, { name: 'Flour' }), { amount: 600, unit: 'g' });
  assert.deepEqual(oneMore({ amount: null, unit: null }, { name: 'Flour' }, 'g'), { amount: 2, unit: 'pcs' });
});

test('a typed amount is added to the one on the list', () => {
  assert.deepEqual(oneMore({ amount: 6, unit: 'pcs' }, { name: 'Eggs', amount: 4 }), { amount: 10, unit: 'pcs' });
  assert.deepEqual(oneMore({ amount: 500, unit: 'g' }, { name: 'Flour', amount: 1, unit: 'kg' }), { amount: 1500, unit: 'g' });
  assert.deepEqual(oneMore({ amount: 2, unit: 'pack' }, { name: 'Flour', amount: 1, unit: 'kg' }), { amount: 1, unit: 'kg' });
  assert.deepEqual(oneMore({ amount: null, unit: null }, { name: 'Milk', amount: 2 }, 'l'), { amount: 2, unit: 'l' });
});
