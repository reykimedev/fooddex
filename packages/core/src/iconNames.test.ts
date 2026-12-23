import assert from 'node:assert/strict';
import { test } from 'node:test';
import { iconName, iconNames, searchIcons } from './iconNames.ts';
import { icons } from './icons.ts';

test('every icon has a German and an English name', () => {
  assert.deepEqual(Object.keys(iconNames).sort(), Object.keys(icons).sort());
  for (const [icon, n] of Object.entries(iconNames)) assert.ok(n.en[0] && n.de[0], icon);
  assert.equal(iconName('cheese', 'de-CH'), 'Käse');
});

test('icons are found in both languages, the name itself first', () => {
  assert.equal(searchIcons('rüebli')[0], 'carrot');
  assert.equal(searchIcons('ruebli')[0], 'carrot');
  assert.equal(searchIcons('Kase')[0], 'cheese');
  assert.equal(searchIcons('salad')[0], 'lettuce');
  assert.equal(searchIcons('tee')[0], 'tea');
  assert.deepEqual(searchIcons('zzz'), []);
  assert.equal(searchIcons('').length, Object.keys(icons).length);
});
