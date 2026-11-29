import assert from 'node:assert/strict';
import { test } from 'node:test';
import { watchChanges, type Wait } from './sync/live.ts';

const tick = () => new Promise((r) => setTimeout(r, 0));

test('acts on a change and asks again from the new cursor', async () => {
  let cursor = 3;
  const asked: number[] = [];
  const answers = [{ cursor: 5, changed: true }];
  const wait: Wait = async (since) => {
    asked.push(since);
    const a = answers.shift();
    if (a) return a;
    await new Promise(() => {}); // hangs like a quiet server
    return { cursor: since, changed: false };
  };
  const stop = watchChanges({ wait, cursor: () => cursor, onChange: (c) => void (cursor = c), sleep: async () => {} });
  for (let i = 0; i < 5; i++) await tick();
  stop();
  assert.deepEqual(asked, [3, 5]);
});

test('backs off when the pull fails and when the server is full', async () => {
  const pauses: number[] = [];
  let calls = 0;
  const wait: Wait = async () => {
    calls++;
    if (calls === 1) return { cursor: 9, changed: true };
    throw Object.assign(new Error('busy'), { status: 503 });
  };
  let stop = () => {};
  const sleep = async (ms: number) => {
    pauses.push(ms);
    if (pauses.length >= 2) stop();
  };
  stop = watchChanges({ wait, cursor: () => 1, onChange: () => {}, sleep });
  for (let i = 0; i < 10; i++) await tick();
  assert.deepEqual(pauses, [5_000, 60_000]);
});
