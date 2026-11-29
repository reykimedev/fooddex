import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyLocal, type Action, type ActionResult } from './sync/actions.ts';
import { memoryStorage, SyncEngine, type PullResponse, type SyncTransport } from './sync/engine.ts';
import { emptyTables, removeRow, tableNames, type EntryRow, type Tables } from './sync/rows.ts';
import { sortEntries } from './sync/sorting.ts';

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

/** A tiny stand-in for the server: applies actions with the shared rules and counts revs. */
function fakeServer(seed: (t: Tables) => void = () => undefined) {
  const tables = emptyTables();
  seed(tables);
  const revs = new Map<string, number>();
  const deleted: { table: string; uid: string; rev: number }[] = [];
  const aliases: Record<string, string> = {};
  let rev = 1;
  for (const name of tableNames) for (const u of Object.keys(tables[name])) revs.set(u, 1);
  const seen = new Map<string, ActionResult>();
  let offline = false;
  let unauthorized = false;

  const snapshot = () => Object.fromEntries(tableNames.map((name) => [name, new Set(Object.keys(tables[name]))]));
  const server: SyncTransport & { tables: Tables; setOffline(v: boolean): void; setUnauthorized(v: boolean): void; pushes: number } = {
    tables,
    pushes: 0,
    setOffline: (v) => (offline = v),
    setUnauthorized: (v) => (unauthorized = v),
    async push(actions: Action[]) {
      if (offline) throw new TypeError('Network request failed');
      if (unauthorized) throw Object.assign(new Error('Sign in'), { status: 401 });
      server.pushes++;
      const results: ActionResult[] = [];
      for (const a of actions) {
        if (seen.has(a.id)) {
          results.push(seen.get(a.id)!);
          continue;
        }
        const before = snapshot();
        const json = (o: unknown) => JSON.stringify(o);
        const old = json(tables);
        const wasAliased = { ...aliases };
        const target = aliases[a.uid] ?? a.uid;
        const gone = deleted.some((d) => d.uid === target);
        applyLocal(tables, a, aliases);
        rev++;
        for (const name of tableNames) {
          for (const u of Object.keys(tables[name])) if (!before[name].has(u) || json(tables[name][u]) !== json(JSON.parse(old)[name][u])) revs.set(u, rev);
          for (const u of before[name]) if (!(u in tables[name])) deleted.push({ table: name, uid: u, rev });
        }
        const merged = aliases[a.uid] && !wasAliased[a.uid];
        const r: ActionResult = merged
          ? { id: a.id, uid: a.uid, status: 'merged', into: aliases[a.uid] }
          : gone && a.type !== 'entry.delete'
            ? { id: a.id, uid: a.uid, status: 'skipped', code: 'deleted' }
            : { id: a.id, uid: a.uid, status: 'applied' };
        seen.set(a.id, r);
        results.push(r);
      }
      return { results, cursor: rev };
    },
    async pull(since: number): Promise<PullResponse> {
      if (offline) throw new TypeError('Network request failed');
      const reset = since <= 0;
      const changes: PullResponse['changes'] = {};
      for (const name of tableNames) {
        changes[name] = Object.values(tables[name]).filter((r) => reset || (revs.get(r.uid) ?? 0) > since) as never;
      }
      return { cursor: rev, reset, changes, deleted: reset ? [] : deleted.filter((d) => d.rev > since) };
    },
  };
  return server;
}

const GROCERIES = '00000000-0000-4000-8000-0000000000a1';
const withList = (t: Tables) => {
  t.lists[GROCERIES] = { uid: GROCERIES, id: 1, name: 'Groceries', position: 0, auto_store: true, store_uids: [] };
};
const names = (t: Tables) => Object.values(t.entries).map((e) => e.name).sort();

test('offline changes show at once, wait, and go out when back online', async () => {
  const server = fakeServer(withList);
  const phone = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  await phone.sync();
  assert.equal(phone.status.online, true);

  server.setOffline(true);
  const milk = await phone.apply('entry.create', { list_uid: GROCERIES, name: 'Milk', category: 'Dairy' });
  await phone.apply('entry.update', { done: true }, milk);
  await phone.sync();
  assert.equal(phone.status.online, false);
  assert.equal(phone.status.pending, 2);
  assert.equal(phone.view.entries[milk].done, true);
  assert.deepEqual(names(server.tables), []);

  server.setOffline(false);
  await phone.sync();
  assert.equal(phone.status.pending, 0);
  assert.equal(server.tables.entries[milk].done, true);
  assert.equal(phone.view.entries[milk].done, true);
});

test('the queue survives a restart of the app', async () => {
  const server = fakeServer(withList);
  const storage = memoryStorage();
  server.setOffline(true);
  const first = new SyncEngine({ storage, transport: server, newUid: uid });
  await first.apply('entry.create', { list_uid: GROCERIES, name: 'Bread' });
  const again = new SyncEngine({ storage, transport: server, newUid: uid });
  await again.load();
  assert.equal(again.status.pending, 1);
  server.setOffline(false);
  await again.sync();
  assert.deepEqual(names(server.tables), ['Bread']);
});

test("two phones: each sees the other's changes, and duplicates merge", async () => {
  const server = fakeServer(withList);
  const a = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const b = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  await a.sync();
  await b.sync();
  const fromA = await a.apply('entry.create', { list_uid: GROCERIES, name: 'Milch', note: '1 l' });
  const fromB = await b.apply('entry.create', { list_uid: GROCERIES, name: 'milch', note: 'lactose free' });
  await b.apply('entry.update', { done: true }, fromB);
  await a.sync();
  await b.sync();
  await a.sync();
  assert.deepEqual(names(a.view), ['Milch']);
  assert.deepEqual(names(b.view), ['Milch']);
  assert.equal(b.resolve(fromB), fromA);
  const row = a.view.entries[fromA];
  assert.equal(row.note, '1 l; lactose free');
  assert.equal(row.done, true);
});

test('a change the server skips goes on the problem list', async () => {
  const server = fakeServer(withList);
  const a = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const b = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const butter = await a.apply('entry.create', { list_uid: GROCERIES, name: 'Butter' });
  await a.sync();
  await b.sync();
  await a.apply('entry.delete', {}, butter);
  await a.sync();
  await b.apply('entry.update', { note: 'salted' }, butter);
  await b.sync();
  assert.equal(b.view.entries[butter], undefined);
  assert.equal(b.status.problems.length, 1);
  assert.equal(b.status.problems[0].result.status, 'skipped');
  await b.dismissProblem(b.status.problems[0].action.id);
  assert.equal(b.status.problems.length, 0);
});

test('signed out: changes wait for the next sign-in', async () => {
  const server = fakeServer(withList);
  const phone = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  server.setUnauthorized(true);
  await phone.apply('entry.create', { list_uid: GROCERIES, name: 'Tea' });
  await phone.sync();
  assert.equal(phone.status.signedOut, true);
  assert.equal(phone.status.pending, 1);
  server.setUnauthorized(false);
  await phone.sync();
  assert.equal(phone.status.signedOut, false);
  assert.deepEqual(names(server.tables), ['Tea']);
});

test('last one used: the list entry shows at once with a uid the server keeps', async () => {
  const server = fakeServer((t) => {
    withList(t);
    t.places.p = { uid: 'p', name: 'Fridge', kind: 'place', parent_uid: null, icon: 'milk', colour: 'sky', label_code: null, check_every_days: null, last_checked_at: null, position: 0 };
    t.products.m = { uid: 'm', name: 'Milk 1 l', barcode: null, brand: null, category: 'Dairy', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
    t.stock.s = { uid: 's', product_uid: 'm', place_uid: 'p', quantity: 1, unit: 'pcs', expires_on: null, opened_on: null };
  });
  const phone = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  await phone.sync();
  server.setOffline(true);
  await phone.useStock('s');
  assert.equal(phone.view.stock.s, undefined);
  const shown = Object.values(phone.view.entries);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].reason, 'used_up');
  server.setOffline(false);
  await phone.sync();
  assert.deepEqual(Object.keys(phone.view.entries), [shown[0].uid]);
});

test('a deleted list takes its entries with it on the phone', () => {
  const t = emptyTables();
  withList(t);
  t.entries.e = { uid: 'e', list_uid: GROCERIES, product_uid: null, chain_uid: null, name: 'x', note: '', category: 'Other', done: false, reason: 'manual' };
  removeRow(t, 'lists', GROCERIES);
  assert.deepEqual(t.entries, {});
});

test('sorting by aisle matches the server rules', () => {
  const t = emptyTables();
  t.chains.migros = { uid: 'migros', name: 'Migros', colour: 'mint' };
  t.chains.coop = { uid: 'coop', name: 'Coop', colour: 'rose' };
  t.stores.alt = { uid: 'alt', chain_uid: 'migros', name: 'Altstadt', own_aisles: false, latitude: null, longitude: null };
  t.aisles.a1 = { uid: 'a1', chain_uid: 'migros', store_uid: null, name: 'Fruit and veg', position: 0, categories: ['Fruit and veg'] };
  t.aisles.a2 = { uid: 'a2', chain_uid: 'migros', store_uid: null, name: 'Bakery', position: 1, categories: ['Bakery'] };
  t.aisles.a3 = { uid: 'a3', chain_uid: 'migros', store_uid: null, name: 'Dairy', position: 2, categories: ['Dairy'] };
  t.placements.p1 = { uid: 'p1', chain_uid: 'migros', store_uid: null, item: 'butter', aisle_name: 'Bakery' };
  const e = (id: number, name: string, category: string, chain_uid: string | null = null): EntryRow => ({
    uid: `e${id}`, id, list_uid: GROCERIES, product_uid: null, chain_uid, name, note: '', category, done: false, reason: 'manual',
  });
  const entries = [e(1, 'Milk', 'Dairy'), e(2, 'Butter', 'Dairy'), e(3, 'Apples', 'Fruit and veg'), e(4, 'Soap', 'Household'), e(5, 'Naturaplan tofu', 'Other', 'coop')];
  const groups = sortEntries(t, entries, t.stores.alt);
  assert.deepEqual(groups.map((g) => g.title), ['Fruit and veg', 'Bakery', 'Dairy', 'Household', 'Coop']);
  assert.deepEqual(groups[1].entries.map((x) => x.name), ['Butter']);
  assert.equal(groups.at(-1)!.only_at, 'Coop');
  assert.deepEqual(sortEntries(t, entries, null).map((g) => g.title), ['Dairy', 'Fruit and veg', 'Household', 'Other']);
});

test('the offline client answers the screens from the copy and queues their changes', async () => {
  const { createOfflineClient } = await import('./sync/local.ts');
  const server = fakeServer((t) => {
    withList(t);
    t.places.p = { uid: 'p', id: 7, name: 'Fridge', kind: 'place', parent_uid: null, icon: 'milk', colour: 'sky', label_code: 'FDX-1', check_every_days: null, last_checked_at: null, position: 0 };
    t.products.m = { uid: 'm', id: 3, name: 'Milk 1 l', barcode: '7610000000000', brand: null, category: 'Dairy', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
    t.stock.s = { uid: 's', id: 9, product_uid: 'm', place_uid: 'p', quantity: 1, unit: 'pcs', expires_on: '2026-12-01', opened_on: null };
  });
  const engine = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const unreachable = new Proxy({}, { get: () => () => Promise.reject(new TypeError('Network request failed')) });
  const api = createOfflineClient(unreachable as never, engine, { today: () => new Date('2026-11-29T10:00:00Z') });
  await engine.sync();
  server.setOffline(true);

  const fridge = await api.place(7);
  assert.equal(fridge.stock[0].product_name, 'Milk 1 l');
  assert.equal(fridge.stock[0].days_left, 2);
  assert.equal((await api.overview()).use_soon.length, 1);
  assert.equal((await api.placeByLabel('FDX-1')).id, 7);
  assert.equal((await api.byBarcode('7610000000000')).found, 'local');

  const used = await api.useStock(9);
  assert.equal(used.left, 0);
  assert.equal(used.added_to_list?.name, 'Milk 1 l');
  const bread = await api.addEntry(1, { name: 'Bread', category: 'Bakery' });
  assert.ok(bread.id < 0, 'made offline: a temporary id');
  await api.updateEntry(bread.id, { done: true });
  const list = await api.list(1);
  assert.deepEqual(list.groups.map((g) => g.title), ['Bakery', 'Dairy']);
  assert.equal(list.open_count, 1);
  assert.equal(engine.status.pending, 3);

  server.setOffline(false);
  await engine.sync();
  assert.equal(engine.status.pending, 0);
  assert.equal(names(server.tables).join(), 'Bread,Milk 1 l');
  assert.equal((await api.list(1)).groups.find((g) => g.title === 'Bakery')?.entries[0].done, true);
});
