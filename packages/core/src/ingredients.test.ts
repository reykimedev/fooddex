import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ingredientList } from './ingredients.ts';

const plain = (i: { text: string }[]) => i.map((p) => p.text).join('');

test('one entry per ingredient, brackets kept together', () => {
  const list = ingredientList('Zutaten: Zucker, Kakaobutter, Emulgator (Lecithine [Soja, Sonnenblume]); Vanille.');
  assert.deepEqual(list.map(plain), ['Zucker', 'Kakaobutter', 'Emulgator (Lecithine [Soja, Sonnenblume])', 'Vanille']);
});

test('allergens marked by Open Food Facts or named by the product are highlighted', () => {
  const [milk] = ingredientList('_VOLLMILCH_pulver (12 %)');
  assert.deepEqual(milk, [{ text: 'VOLLMILCH', allergen: true }, { text: 'pulver (12 %)', allergen: false }]);
  const [cereal] = ingredientList('Wheat flour', ['en:wheat']);
  assert.deepEqual(cereal, [{ text: 'Wheat', allergen: true }, { text: ' flour', allergen: false }]);
  assert.deepEqual(ingredientList('Buckwheat', ['en:wheat'])[0], [{ text: 'Buckwheat', allergen: false }]);
});

test('empty and odd texts', () => {
  assert.deepEqual(ingredientList(''), []);
  assert.deepEqual(ingredientList('Wasser, , Salz').map(plain), ['Wasser', 'Salz']);
});
