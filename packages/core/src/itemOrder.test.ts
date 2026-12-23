import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entryNames, orderAfterMove } from './itemOrder.ts';

const n = (...names: string[]) => names.map((x) => [x]);

test('the first move in a section writes down what shows', () => {
  assert.deepEqual(orderAfterMove([], n('milk', 'butter', 'eggs'), 0), ['milk', 'butter', 'eggs']);
  assert.deepEqual(orderAfterMove([], n('butter', 'eggs', 'milk'), 2), ['butter', 'eggs', 'milk']);
});

test('items not on the list keep their place', () => {
  // Cream is not on the list; milk goes behind butter.
  assert.deepEqual(orderAfterMove(['milk', 'butter', 'cream', 'eggs'], n('butter', 'milk', 'eggs'), 1), ['butter', 'milk', 'cream', 'eggs']);
  assert.deepEqual(orderAfterMove(['cream', 'milk', 'eggs'], n('eggs', 'milk'), 0), ['cream', 'eggs', 'milk']);
});

test('an item is found under each of its names', () => {
  const milk = entryNames({ name: 'Milch  UHT' }, { name_de: 'Milch', name_en: 'Milk' });
  assert.deepEqual(milk, ['milch uht', 'milch', 'milk']);
  assert.deepEqual(orderAfterMove(['milk', 'eggs'], [['eggs'], milk], 1), ['eggs', 'milch uht']);
});

test('an item from another section comes in where it was dropped', () => {
  assert.deepEqual(orderAfterMove(['milk', 'eggs'], n('milk', 'yeast', 'eggs'), 1), ['milk', 'yeast', 'eggs']);
  assert.deepEqual(orderAfterMove([], n('yeast'), 0), ['yeast']);
});
