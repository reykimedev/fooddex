import assert from 'node:assert/strict';
import { test } from 'node:test';
import { icons, suggestIcon } from './icons.ts';
import { categoryColour, cssVariables, expiryColour } from './tokens.ts';
import { expiryKey, resources } from './i18n.ts';
import { Product, offDetails } from './types.ts';

test('icon suggestions', () => {
  assert.equal(suggestIcon('Vollmilch 1 l'), 'milk');
  assert.equal(suggestIcon('Toilet roll'), 'roll');
  assert.equal(suggestIcon('Rotwein'), 'wine');
  assert.equal(suggestIcon('Ei'), 'egg');
  assert.equal(suggestIcon('Something new'), 'basket');
});

test('icon suggestions for the catalog icons', () => {
  // Short or ambiguous keys must not catch longer words (pea in pear, nut in nutmeg).
  assert.equal(suggestIcon('Pears'), 'pear');
  assert.equal(suggestIcon('Peas'), 'peapod');
  assert.equal(suggestIcon('Nutmeg'), 'spice');
  assert.equal(suggestIcon('Haselnüsse'), 'nut');
  assert.equal(suggestIcon('Ginger'), 'potato');
  assert.equal(suggestIcon('Cornflakes'), 'bowl');
  assert.equal(suggestIcon('Eierschwämme Pilze'), 'mushroom');
  assert.equal(suggestIcon('Chocolate'), 'chocolate');
});

test('every icon is a valid stroke path', () => {
  for (const [name, d] of Object.entries(icons)) assert.match(d, /^M[\d .,\-MLHVCSQTAZmlhvcsqtaz]+$/, name);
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

test('nearby stores: only the list stores, nearest first', async () => {
  const { nearbyStores, distance } = await import('./location.ts');
  const st = (id: number, latitude: number | null, longitude: number | null) =>
    ({ id, chain_id: null, chain_name: null, name: `S${id}`, label: `S${id}`, own_aisles: false, latitude, longitude });
  const here = { latitude: 47.3769, longitude: 8.5417 };
  assert.ok(Math.abs(distance(here, { latitude: 47.3778, longitude: 8.5417 }) - 100) < 2);
  const found = nearbyStores([st(1, 47.3778, 8.5417), st(2, 47.3772, 8.5417), st(3, 47.39, 8.54), st(4, null, null)], here);
  assert.deepEqual(found.map((s) => s.id), [2, 1]);
});

test('category icons and colours', async () => {
  const { categoryIcon, itemIcon, icons } = await import('./icons.ts');
  assert.equal(categoryIcon('Pets and baby'), 'paw');
  assert.equal(categoryIcon('Unknown'), 'basket');
  assert.equal(itemIcon(null, 'Something new', 'Snacks'), 'crisps');
  assert.equal(itemIcon(null, 'Vollmilch', 'Snacks'), 'milk');
  assert.equal(itemIcon('egg', 'Vollmilch', 'Snacks'), 'egg');
  assert.equal(itemIcon(null, 'Handschuhe', 'Clothes'), 'glove');
  assert.equal(itemIcon(null, 'Winterschuhe', 'Clothes'), 'shoe');
  for (const c of ['Bakery', 'Baking', 'Bathroom and pharmacy', 'Breakfast', 'Dairy', 'Drinks', 'Frozen', 'Fruit and veg', 'Household',
    'Meat and fish', 'Pasta and rice', 'Pets and baby', 'Ready meals', 'Snacks', 'Spices and sauces', 'Tins and jars',
    'Clothes', 'Free time', 'Furniture', 'Hobby', 'Sport', 'Tech']) {
    assert.ok(icons[categoryIcon(c)], c);
    assert.notEqual(categoryColour(c), 'grey', c);
  }
});

test('product details from Open Food Facts data, and older servers without them', () => {
  const d = offDetails({ brands: 'Emmi, Migros', ingredients_text: 'Lait', ingredients_text_de: 'Milch &quot;UHT&quot; &#252;', ecoscore_grade: 'B', image_front_url: 'https://x/front.jpg', nova_group: 1 });
  assert.deepEqual(d.brands, ['Emmi', 'Migros']);
  assert.equal(d.ingredients, 'Milch "UHT" ü');
  assert.equal(d.ingredients_en, 'Lait'); // no English text: the product's own language
  assert.equal(d.ecoscore, 'b');
  assert.equal(d.image_front, 'https://x/front.jpg');
  assert.equal(offDetails(null).generic_name, null);
  const old = Product.parse({ id: 1, name: 'Milch', barcode: null, brand: null, category: 'Dairy', icon: null, colour: null, image_url: null, min_stock: 0, list_id: null, auto_list: true, source: 'manual', in_stock: 0 });
  assert.deepEqual(old.details, offDetails({}));
});
