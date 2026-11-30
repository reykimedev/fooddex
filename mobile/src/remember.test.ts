/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forgetRemembered, keepAnswer, remembered, type Keep } from './remember.ts';

const memory = (): Keep & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => { data.set(k, v); },
    remove: async (k) => { data.delete(k); },
  };
};
const refused = (status: number) => Object.assign(new Error('refused'), { status });
const me = { user: { id: 1, display_name: 'Anna', username: 'anna' } };

test('online, the answer is passed through and kept', async () => {
  const keep = memory();
  const call = remembered(keep, 'me', async () => me);
  assert.deepEqual(await call(), me);
  assert.equal(keep.data.get('remembered.me'), JSON.stringify(me));
});

test('without a connection, the kept answer is given', async () => {
  const keep = memory();
  let up = true;
  const call = remembered(keep, 'me', async () => {
    if (!up) throw new TypeError('Network request failed');
    return me;
  });
  await call();
  up = false;
  assert.deepEqual(await call(), me);
});

test('a server error (502 from the proxy) also gives the kept answer', async () => {
  const keep = memory();
  await keep.set('remembered.me', JSON.stringify(me));
  assert.deepEqual(await remembered(keep, 'me', async () => { throw refused(502); })(), me);
});

test('a refused session still fails, so the sign-in comes back', async () => {
  const keep = memory();
  await keep.set('remembered.me', JSON.stringify(me));
  await assert.rejects(remembered(keep, 'me', async () => { throw refused(401); })(), { status: 401 });
});

test('nothing kept yet: the error goes through', async () => {
  await assert.rejects(remembered(memory(), 'me', async () => { throw new TypeError('offline'); })(), TypeError);
});

test('a slow network: the kept answer comes after the patience, the late answer is kept for next time', async () => {
  const keep = memory();
  await keep.set('remembered.me', JSON.stringify(me));
  const later = { user: { ...me.user, display_name: 'Anni' } };
  let answer: (v: typeof me) => void = () => undefined;
  const call = remembered(keep, 'me', () => new Promise<typeof me>((r) => { answer = r; }), 20);
  assert.deepEqual(await call(), me);
  answer(later);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(keep.data.get('remembered.me'), JSON.stringify(later));
});

test('slow with nothing kept: waits for the answer', async () => {
  const call = remembered(memory(), 'me', () => new Promise<typeof me>((r) => setTimeout(() => r(me), 40)), 10);
  assert.deepEqual(await call(), me);
});

test('signing in keeps who you are before the first answer', async () => {
  const keep = memory();
  await keepAnswer(keep, 'me', me);
  assert.deepEqual(await remembered(keep, 'me', async () => { throw new TypeError('offline'); })(), me);
});

test('sign-out forgets what was kept, and nothing else', async () => {
  const keep = memory();
  await keep.set('remembered.me', '{}');
  await keep.set('remembered.members', '[]');
  await keep.set('server', 'https://x');
  await forgetRemembered(keep);
  assert.deepEqual([...keep.data.keys()], ['server']);
});
