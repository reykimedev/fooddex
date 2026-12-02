import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from './api.ts';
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

test('sync: a server that stops answering no longer reads as reachable', async () => {
  let down = false;
  const transport: SyncTransport = {
    pull: () => (down ? never() : Promise.resolve({ cursor: 1, reset: false, changes: {}, deleted: [] })),
    push: async () => ({ results: [], cursor: 0 }),
  };
  const engine = new SyncEngine({ storage: memoryStorage(), transport, patienceMs: 10 });
  assert.equal(engine.status.online, null); // not known until a sync has answered
  await engine.sync();
  assert.equal(engine.status.online, true);
  down = true; // e.g. on mobile data, where the server cannot be reached
  void engine.sync(); // the sync every 30 seconds, not a pull down
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(engine.status.online, false);
});

test('sync: a gateway saying the server is down reads as not reachable', async () => {
  const transport: SyncTransport = {
    pull: async () => { throw Object.assign(new Error('Bad Gateway'), { status: 502 }); },
    push: async () => ({ results: [], cursor: 0 }),
  };
  const engine = new SyncEngine({ storage: memoryStorage(), transport });
  await engine.sync();
  assert.equal(engine.status.online, false);
});

test('client: a request with a timeout gives up like a lost connection', async () => {
  const hanging = ((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new TypeError('Network request failed')));
  })) as typeof fetch;
  const client = createClient('http://server.example', { fetch: hanging, timeoutMs: 10 });
  await assert.rejects(client.syncPull(0), (e: unknown) => (e as { status?: unknown }).status === undefined);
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
