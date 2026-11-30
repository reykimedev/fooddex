import assert from 'node:assert/strict';
import test from 'node:test';
import { byDue, dueScore } from './due.ts';

const item = (days_left: number | null, extra: Partial<{ opened_on: string | null; fill_percent: number | null; quantity: number }> = {}) =>
  ({ days_left, opened_on: null, fill_percent: null, quantity: 1, ...extra });

test('past or today is most urgent, then less each day', () => {
  assert.equal(dueScore(item(0)), 100);
  assert.equal(dueScore(item(-3)), 100);
  assert.equal(dueScore(item(1)), 80);
  assert.equal(dueScore(item(7)), 21);
  assert.equal(dueScore(item(null)), 0);
});

test('opened, almost empty and more to get through move it up', () => {
  assert.equal(dueScore(item(3, { opened_on: '2026-11-28' })), 61);
  assert.equal(dueScore(item(null, { opened_on: '2026-11-28', fill_percent: 20 })), 15);
  assert.equal(dueScore(item(2, { quantity: 9 })), 64 + 8);
});

test('opened yoghurt in 2 days comes before closed cheese in 2 days, both after milk today', () => {
  const milk = { name: 'milk', ...item(0) };
  const cheese = { name: 'cheese', ...item(2) };
  const yoghurt = { name: 'yoghurt', ...item(2, { opened_on: '2026-11-29' }) };
  assert.deepEqual([cheese, yoghurt, milk].sort(byDue).map((x) => x.name), ['milk', 'yoghurt', 'cheese']);
});
