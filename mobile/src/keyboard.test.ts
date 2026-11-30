/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyboardCover } from './keyboard.ts';

test('Android adds the navigation bar under the keyboard', () => {
  assert.equal(keyboardCover(290, 'android', 48), 338);
  assert.equal(keyboardCover(290, 'ios', 34), 290);
});

test('a hidden keyboard or a browser covers nothing', () => {
  assert.equal(keyboardCover(undefined, 'android', 48), 0);
  assert.equal(keyboardCover(null, 'android', 48), 0);
  assert.equal(keyboardCover(0, 'android', 48), 0);
  assert.equal(keyboardCover(300, 'web', 0), 0);
});
