import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropIndex, moveTo } from './dragOrder.ts';

const rows = [0, 56, 112, 168].map((y) => ({ y, height: 56 }));

test('a row lands where its middle is', () => {
  assert.equal(dropIndex(rows, 0, 10), 0); // a small move stays
  assert.equal(dropIndex(rows, 0, 60), 1); // past the next row's middle
  assert.equal(dropIndex(rows, 0, 130), 2);
  assert.equal(dropIndex(rows, 3, -120), 1);
  assert.equal(dropIndex(rows, 1, 900), 3); // past the end: the end
  assert.equal(dropIndex(rows, 2, -900), 0);
});

test('rows not measured yet are skipped', () => {
  assert.equal(dropIndex([rows[0], undefined, rows[2]], 0, 130), 2);
  assert.equal(dropIndex([undefined, rows[1]], 0, 50), 0);
});

test('moving an id keeps the others in order', () => {
  assert.deepEqual(moveTo([1, 2, 3, 4], 0, 2), [2, 3, 1, 4]);
  assert.deepEqual(moveTo([1, 2, 3, 4], 3, 0), [4, 1, 2, 3]);
  assert.deepEqual(moveTo([1, 2, 3], 1, 1), [1, 2, 3]);
});
