import assert from 'node:assert/strict';
import { test } from 'node:test';
import { within } from './refresh.ts';
import { memoryStorage, SyncEngine, type PullResponse, type SyncTransport } from './sync/engine.ts';

const never = <T>() => new Promise<T>(() => {});

test('within: done when the work ends in time, also when it fails', async () => {
  assert.equal(await within(Promise.resolve(1), 50), 'done');
  assert.equal(await within(Promise.reject(new Error('down')), 50), 'done');
});

test('within: slow when the work hangs', async () => {
  assert.equal(await within(never(), 10), 'slow');
});

test('syncWithin: a server that never answers shows offline after the wait', async () => {
  const transport: SyncTransport = { pull: () => never(), push: () => never() };
  const engine = new SyncEngine({ storage: memoryStorage(), transport });
  assert.equal(await engine.syncWithin(10), 'slow');
  assert.equal(engine.status.online, false);
  assert.equal(engine.status.syncing, true); // the request carries on
});

test('syncWithin: a late answer still brings the bar back online', async () => {
  let answer: (r: PullResponse) => void = () => {};
  const late = new Promise<PullResponse>((r) => { answer = r; });
  const transport: SyncTransport = {
    pull: () => late,
    push: async () => ({ results: [], cursor: 0 }),
  };
  const engine = new SyncEngine({ storage: memoryStorage(), transport });
  assert.equal(await engine.syncWithin(10), 'slow');
  assert.equal(engine.status.online, false);
  const running = engine.sync(); // joins the open one, as the 30-second sync would
  answer({ cursor: 4, reset: false, changes: {}, deleted: [] });
  await running;
  assert.equal(engine.status.online, true);
  assert.equal(engine.cursor, 4);
});

test('syncWithin: a quick sync is done and online', async () => {
  const transport: SyncTransport = {
    pull: async () => ({ cursor: 2, reset: false, changes: {}, deleted: [] }),
    push: async () => ({ results: [], cursor: 0 }),
  };
  const engine = new SyncEngine({ storage: memoryStorage(), transport });
  assert.equal(await engine.syncWithin(1000), 'done');
  assert.equal(engine.status.online, true);
});
