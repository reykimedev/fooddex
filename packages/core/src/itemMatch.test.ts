import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itemNameFromProduct, typeInName } from './itemMatch.ts';

const types = [
  { id: 1, name_de: 'Milch', name_en: 'Milk' },
  { id: 2, name_de: 'Mayonnaise', name_en: 'Mayonnaise' },
  { id: 3, name_de: 'Grüne Bohnen', name_en: 'Green beans' },
  { id: 4, name_de: 'Ei', name_en: 'Egg' },
  { id: 5, name_de: 'Hafermilch', name_en: 'Oat milk' },
  { id: 6, name_de: 'Senf', name_en: 'Mustard', hidden: true },
];

test('an item name in the product name finds the item', () => {
  assert.equal(typeInName(types, 'Thomy Mayonnaise')?.id, 2);
  assert.equal(typeInName(types, 'Vollmilch 1 l')?.id, 1);
  assert.equal(typeInName(types, 'Bio grüne Bohnen')?.id, 3);
});

test('the longest name wins', () => {
  assert.equal(typeInName(types, 'Hafermilch Barista')?.id, 5);
  assert.equal(typeInName(types, 'Oat milk')?.id, 5);
});

test('short names, hidden items and no match give nothing', () => {
  assert.equal(typeInName(types, 'Ei Nudeln'), null);
  assert.equal(typeInName(types, 'Thomy Senf'), null);
  assert.equal(typeInName(types, 'Rivella rot'), null);
  assert.equal(typeInName(types, ''), null);
});

test('a new item name drops the brand and the package size', () => {
  assert.equal(itemNameFromProduct('M-Classic Vollmilch 1 l', 'M-Classic'), 'Vollmilch');
  assert.equal(itemNameFromProduct('Rivella rot 6 x 1.5l'), 'Rivella rot');
  assert.equal(itemNameFromProduct('Spaghetti 500g', ''), 'Spaghetti');
  assert.equal(itemNameFromProduct('Zweifel Chips Paprika 175 g', 'zweifel'), 'Chips Paprika');
  assert.equal(itemNameFromProduct('Rivella'), 'Rivella');
});
