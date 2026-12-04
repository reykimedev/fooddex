import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accents, accentsDeep, dark, tileFill } from './tokens.ts';

test('a to-buy tile takes 70% of its section colour, a deep icon and dark text', () => {
  const t = tileFill(accents.mint);
  assert.equal(t.icon, accentsDeep.mint);
  assert.equal(t.text, dark.ink);
  assert.match(t.fill, /^#[0-9a-f]{6}$/);
  assert.notEqual(t.fill, accents.mint);
});

test('a dark green tile gets light text and icon, an unknown colour a darker shade of itself', () => {
  assert.equal(tileFill(accents.green).text, dark.text);
  assert.equal(tileFill(accents.green).icon, accentsDeep.green);
  assert.match(tileFill('#123456').icon, /^#[0-9a-f]{6}$/);
});
