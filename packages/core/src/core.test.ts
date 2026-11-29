import assert from 'node:assert/strict';
import { test } from 'node:test';
import { suggestIcon } from './icons.ts';
import { categoryColour, cssVariables, expiryColour } from './tokens.ts';
import { expiryKey, resources } from './i18n.ts';

test('icon suggestions', () => {
  assert.equal(suggestIcon('Vollmilch 1 l'), 'milk');
  assert.equal(suggestIcon('Toilet roll'), 'roll');
  assert.equal(suggestIcon('Rotwein'), 'wine');
  assert.equal(suggestIcon('Ei'), 'egg');
  assert.equal(suggestIcon('Something new'), 'basket');
});

test('expiry colours and labels', () => {
  assert.equal(expiryColour(1), 'rose');
  assert.equal(expiryColour(3), 'butter');
  assert.equal(expiryColour(10), 'mint');
  assert.deepEqual(expiryKey(1), { key: 'expiry.tomorrow' });
  assert.deepEqual(expiryKey(4), { key: 'expiry.days', count: 4 });
});

test('tokens', () => {
  assert.equal(categoryColour('Dairy'), 'sky');
  assert.equal(cssVariables()['--fdx-ground'], '#1F201D');
  assert.equal(cssVariables()['--fdx-line-strong'], '#3A3B36');
});

test('german and english have the same keys', () => {
  assert.deepEqual(Object.keys(resources.de.translation).sort(), Object.keys(resources.en.translation).sort());
});
