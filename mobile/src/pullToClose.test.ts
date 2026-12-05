/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gripReleasedToClose, pullFollow, pulledToClose, pushedToOpen, swipeDirection } from './pullToClose.ts';

test('a long pull down at the top closes', () => {
  assert.equal(pulledToClose({ startOffset: 0, endOffset: 0, startY: 200, endY: 300 }), true);
  // iOS lets the list bounce past its top.
  assert.equal(pulledToClose({ startOffset: 0, endOffset: -40, startY: 200, endY: 300 }), true);
});

test('a drag on the grip closes when far enough down or flicked', () => {
  assert.equal(gripReleasedToClose(90, 0), true);
  assert.equal(gripReleasedToClose(30, 0.8), true); // a quick flick
  assert.equal(gripReleasedToClose(30, 0.1), false); // slow and short: springs back
  assert.equal(gripReleasedToClose(5, 2), false); // a tap that twitched
  assert.equal(gripReleasedToClose(-100, 0), false); // up
});

test('the panel follows a pull down only while its list is at the top', () => {
  assert.equal(pullFollow({ startOffset: 0, endOffset: 0, startY: 100, endY: 160 }), 60);
  assert.equal(pullFollow({ startOffset: 0, endOffset: 0, startY: 100, endY: 60 }), 0); // up: stays put
  assert.equal(pullFollow({ startOffset: 40, endOffset: 0, startY: 100, endY: 200 }), 0); // scrolled back up first
});

test('a short pull, or one that started scrolled down, does not', () => {
  assert.equal(pulledToClose({ startOffset: 0, endOffset: 0, startY: 200, endY: 240 }), false);
  assert.equal(pulledToClose({ startOffset: 120, endOffset: 0, startY: 200, endY: 400 }), false);
  assert.equal(pulledToClose({ startOffset: 0, endOffset: 30, startY: 200, endY: 300 }), false);
  assert.equal(pulledToClose({ startOffset: 0, endOffset: 0, startY: 300, endY: 100 }), false);
});

test('a long push up at the end of the list opens', () => {
  assert.equal(pushedToOpen({ startOffset: 400, endOffset: 400, endOfList: 400, startY: 500, endY: 400 }), true);
  // A list that fits on the screen is always at its end; iOS lets it bounce past.
  assert.equal(pushedToOpen({ startOffset: 0, endOffset: 30, endOfList: -200, startY: 500, endY: 400 }), true);
});

test('a short push, or one that started above the end, does not', () => {
  assert.equal(pushedToOpen({ startOffset: 400, endOffset: 400, endOfList: 400, startY: 500, endY: 460 }), false);
  assert.equal(pushedToOpen({ startOffset: 100, endOffset: 400, endOfList: 400, startY: 700, endY: 300 }), false);
  assert.equal(pushedToOpen({ startOffset: 400, endOffset: 400, endOfList: 400, startY: 400, endY: 500 }), false);
});

test('swipes on the add bar go up or down, taps and sideways swipes do nothing', () => {
  assert.equal(swipeDirection({ startX: 100, startY: 600, endX: 110, endY: 540 }), 'up');
  assert.equal(swipeDirection({ startX: 100, startY: 600, endX: 90, endY: 660 }), 'down');
  assert.equal(swipeDirection({ startX: 100, startY: 600, endX: 102, endY: 603 }), null);
  assert.equal(swipeDirection({ startX: 100, startY: 600, endX: 220, endY: 550 }), null);
});
