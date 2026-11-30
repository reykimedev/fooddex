/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pulledToClose } from './pullToClose.ts';

test('a long pull down at the top closes', () => {
  assert.equal(pulledToClose({ startOffset: 0, endOffset: 0, startY: 200, endY: 300 }), true);
  // iOS lets the list bounce past its top.
  assert.equal(pulledToClose({ startOffset: 0, endOffset: -40, startY: 200, endY: 300 }), true);
});

test('a short pull, or one that started scrolled down, does not', () => {
  assert.equal(pulledToClose({ startOffset: 0, endOffset: 0, startY: 200, endY: 240 }), false);
  assert.equal(pulledToClose({ startOffset: 120, endOffset: 0, startY: 200, endY: 400 }), false);
  assert.equal(pulledToClose({ startOffset: 0, endOffset: 30, startY: 200, endY: 300 }), false);
  assert.equal(pulledToClose({ startOffset: 0, endOffset: 0, startY: 300, endY: 100 }), false);
});
