import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryStorage, SyncEngine, type PullResponse, type SyncTransport } from './sync/engine.ts';
import { createOfflineClient } from './sync/local.ts';
import { emptyTables } from './sync/rows.ts';
import { ItemType, ListEntry } from './types.ts';

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

test('an older server without repeats still reads, and a repeat entry is a list reason', () => {
  const t = ItemType.parse({
    id: 1, key: null, name_de: 'Brot', name_en: 'Bread', category: 'Bakery', icon: null, colour: null, off_tags: [], form: null,
    min_stock: 0, auto_list: true, list_id: null, preferred_product_id: null, hidden: false, product_count: 0, in_stock: 0,
  });
  assert.deepEqual([t.repeat_every, t.repeat_unit, t.repeat_next], [0, 'week', null]);
  assert.equal(ListEntry.shape.reason.parse('repeat'), 'repeat');
});

test('offline, a repeat set on an item shows at once (#51)', async () => {
  const tables = emptyTables();
  tables.types.bread = { uid: 'bread', id: 4, key: null, name_de: 'Zopf', name_en: 'Plait', category: 'Bakery', icon: null, colour: null, off_tags: [], form: null, min_stock: 0, auto_list: true, list_uid: null, preferred_product_uid: null, hidden: false };
  let pulled = false;
  const transport: SyncTransport = {
    pull: async (): Promise<PullResponse> => {
      if (pulled) throw new TypeError('Network request failed');
      pulled = true;
      return { cursor: 1, reset: true, changes: Object.fromEntries(Object.entries(tables).map(([k, rows]) => [k, Object.values(rows)])), deleted: [] };
    },
    push: async (actions) => {
      if (actions.length) throw new TypeError('Network request failed');
      return { results: [], cursor: 1 };
    },
  };
  const engine = new SyncEngine({ storage: memoryStorage(), transport, newUid: uid });
  const unreachable = new Proxy({}, { get: () => () => Promise.reject(new TypeError('Network request failed')) });
  const api = createOfflineClient(unreachable as never, engine);
  await engine.sync();

  assert.equal((await api.itemType(4)).repeat_every, 0);
  const t = await api.updateType(4, { repeat_every: 2, repeat_unit: 'month', repeat_next: '2027-01-29' });
  assert.deepEqual([t.repeat_every, t.repeat_unit, t.repeat_next], [2, 'month', '2027-01-29']);
  assert.equal(engine.status.pending, 1); // waits for the server, which takes it as is
  assert.equal((await api.itemType(4)).repeat_next, '2027-01-29');
});
