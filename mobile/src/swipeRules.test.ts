import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rowTakes, tabAfterSwipe } from './swipeRules.ts';

test('a swipe goes to the next tab to the left and back a tab to the right', () => {
  const tabs = ['items', 'check'] as const;
  assert.equal(tabAfterSwipe(tabs, 'items', -80), 'check');
  assert.equal(tabAfterSwipe(tabs, 'check', 80), 'items');
  assert.equal(tabAfterSwipe(tabs, 'items', 80), 'items'); // already first
  assert.equal(tabAfterSwipe(tabs, 'check', 30), 'check'); // too short
});

test('a row lets a swipe through when it has no action that way', () => {
  const use = { run: () => undefined };
  assert.equal(rowTakes(40, 2, { left: use }), false); // right swipe: goes to the tabs
  assert.equal(rowTakes(-40, 2, { left: use }), true);
  assert.equal(rowTakes(40, 2, { right: use }), true);
  assert.equal(rowTakes(-40, 2, { right: use }), false);
  assert.equal(rowTakes(-40, 2, { longLeft: use }), true);
  assert.equal(rowTakes(40, 30, { right: use }), false); // more down than sideways: the list scrolls
});
