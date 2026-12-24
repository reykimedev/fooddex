/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AutoSave, type SaveState } from './autosave.ts';

type Item = { name: string; icon: string; category: string };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('typing sends the name once, when it pauses', async () => {
  const sent: Partial<Item>[] = [];
  const auto = new AutoSave<Item>(async (p) => { sent.push(p); });
  for (const name of ['M', 'Mi', 'Milk']) auto.change({ name }, 20);
  assert.deepEqual(sent, []);
  await pause(60);
  assert.deepEqual(sent, [{ name: 'Milk' }]);
});

test('closing sends what still waits, and only the changed fields', async () => {
  const sent: Partial<Item>[] = [];
  const auto = new AutoSave<Item>(async (p) => { sent.push(p); });
  auto.change({ name: 'Milk' }, 10_000);
  await auto.flush();
  await auto.flush();
  assert.deepEqual(sent, [{ name: 'Milk' }]);
});

test('an emptied name is not sent', async () => {
  const sent: Partial<Item>[] = [];
  const auto = new AutoSave<Item>(async (p) => { sent.push(p); });
  auto.change({ name: 'M' }, 10);
  auto.drop('name');
  await pause(30);
  assert.deepEqual(sent, []);
});

test('one request at a time, the newest value last', async () => {
  const sent: Partial<Item>[] = [];
  let open = 0;
  const auto = new AutoSave<Item>(async (p) => {
    assert.equal(++open, 1);
    await pause(20);
    sent.push(p);
    open--;
  });
  auto.change({ icon: 'milk' });
  await pause(5);
  auto.change({ icon: 'cheese' });
  auto.change({ icon: 'bread', category: 'Bakery' });
  await pause(80);
  assert.deepEqual(sent, [{ icon: 'milk' }, { icon: 'bread', category: 'Bakery' }]);
});

test('a failed change is kept and sent again with the next one', async () => {
  const sent: Partial<Item>[] = [];
  const states: SaveState[] = [];
  let down = true;
  const auto = new AutoSave<Item>(async (p) => {
    if (down) throw new Error('offline');
    sent.push(p);
  }, (s) => states.push(s));
  auto.change({ icon: 'milk', category: 'Dairy' });
  await pause(10);
  assert.equal(states.at(-1), 'failed');
  down = false;
  auto.change({ icon: 'cheese' });
  await pause(10);
  assert.deepEqual(sent, [{ icon: 'cheese', category: 'Dairy' }]);
  assert.equal(states.at(-1), 'saved');
});
