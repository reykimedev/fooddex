/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { showViewfinder } from './scanLayout.ts';

const base = { tab: 'check', found: false, manual: false, search: '', typing: false } as const;

test('Check shows the viewfinder until the search field is used', () => {
  assert.equal(showViewfinder(base), true);
});

test('the keyboard hides the viewfinder, even before anything is typed', () => {
  assert.equal(showViewfinder({ ...base, typing: true }), false);
  assert.equal(showViewfinder({ ...base, tab: 'items', typing: true }), false);
});

test('a search, a hand-typed code or a result hide the viewfinder', () => {
  assert.equal(showViewfinder({ ...base, search: 'milk' }), false);
  assert.equal(showViewfinder({ ...base, search: '  ' }), true);
  assert.equal(showViewfinder({ ...base, tab: 'items', manual: true }), false);
  assert.equal(showViewfinder({ ...base, tab: 'labels', found: true }), false);
  assert.equal(showViewfinder({ ...base, tab: 'items', search: 'milk' }), true);
});
