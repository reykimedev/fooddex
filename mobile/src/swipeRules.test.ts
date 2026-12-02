import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rowTakes, tabAfterSwipe, tabFollow, upOrDown } from './swipeRules.ts';

test('a swipe goes to the next tab to the left and back a tab to the right', () => {
  const tabs = ['items', 'check'] as const;
  assert.equal(tabAfterSwipe(tabs, 'items', -80), 'check');
  assert.equal(tabAfterSwipe(tabs, 'check', 80), 'items');
  assert.equal(tabAfterSwipe(tabs, 'items', 80), 'items'); // already first
  assert.equal(tabAfterSwipe(tabs, 'check', 30), 'check'); // too short
});

test('a swipe up or down counts only when it goes mostly up or down and far enough', () => {
  assert.equal(upOrDown(10, 90, 80), 'down');
  assert.equal(upOrDown(-10, -90, 80), 'up');
  assert.equal(upOrDown(0, 60, 80), null); // too short
  assert.equal(upOrDown(60, 90, 80), null); // as much sideways: a tab swipe
});

test('tab content follows the finger, and holds back where there is no tab', () => {
  assert.equal(tabFollow(-100, 24, true, true), -76);
  assert.equal(tabFollow(100, 24, true, true), 76);
  assert.equal(tabFollow(100, 24, false, true), 76 / 3); // first tab: nothing to the left
  assert.equal(tabFollow(10, 24, true, true), 0); // not taken yet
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
