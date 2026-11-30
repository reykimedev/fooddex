import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itemsWithin, placeMatches } from './places.ts';

test('a search finds a place or box by its name or the place it is in', () => {
  const byId = new Map([[1, { name: 'Gefrierschrank' }]]);
  const drawer = { name: 'Schublade 2', parent_id: 1 };
  assert.ok(placeMatches(drawer, byId, 'schublade'));
  assert.ok(placeMatches(drawer, byId, 'gefrier 2'));
  assert.ok(!placeMatches(drawer, byId, 'keller'));
  assert.ok(placeMatches({ name: 'Küche', parent_id: null }, byId, 'KUCHE'));
  assert.ok(placeMatches(drawer, byId, '  '));
});

test('a place counts the items in its boxes, however deep', () => {
  const fridge = { id: 1, parent_id: null, item_count: 0 };
  const places = [
    fridge,
    { id: 2, parent_id: 1, item_count: 5 }, // drawer
    { id: 3, parent_id: 2, item_count: 2 }, // box in the drawer
    { id: 4, parent_id: 1, item_count: 3 }, // door
    { id: 5, parent_id: null, item_count: 7 }, // pantry, not in the fridge
  ];
  assert.equal(itemsWithin(fridge, places), 10);
  assert.equal(itemsWithin(places[1], places), 7);
  assert.equal(itemsWithin(places[4], places), 7);
});

test('a loop in the places counts each once', () => {
  const a = { id: 1, parent_id: 2, item_count: 1 };
  const b = { id: 2, parent_id: 1, item_count: 2 };
  assert.equal(itemsWithin(a, [a, b]), 3);
});
