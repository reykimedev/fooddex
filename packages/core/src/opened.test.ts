import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openedUseBy, useBy } from './opened.ts';

test('an opened package keeps for its rule, across month ends', () => {
  assert.equal(openedUseBy('2026-11-29', 4), '2026-12-03');
  assert.equal(openedUseBy('2026-11-29', null), null);
  assert.equal(openedUseBy(null, 4), null);
});

test('the earlier of best-before and the opened countdown counts', () => {
  assert.equal(useBy('2027-01-10', '2026-12-03'), '2026-12-03');
  assert.equal(useBy('2026-12-01', '2026-12-03'), '2026-12-01');
  assert.equal(useBy(null, '2026-12-03'), '2026-12-03');
  assert.equal(useBy(null, null), null);
});
