import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchWords, typeNamed } from './filters.ts';
import { applyLocal, type Action, type ActionResult } from './sync/actions.ts';
import { nextStamp, seen } from './sync/clock.ts';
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

test('the clock stamps after its last stamp and after the newest server time seen', () => {
  assert.equal(nextStamp(0, 1000), 1000);
  assert.equal(nextStamp(1000, 1000), 1001); // two changes in one ms keep their order
  assert.equal(nextStamp(5000, 1000), 5001); // a clock set back still stamps after what it gave out
  assert.equal(seen(1000, '2026-12-02T08:00:00.000Z'), Date.parse('2026-12-02T08:00:00.000Z'));
  assert.equal(seen(Date.parse('2026-12-03T00:00:00Z'), '2026-12-02T08:00:00.000Z'), Date.parse('2026-12-03T00:00:00Z'));
  assert.equal(seen(1000, undefined), 1000);
  assert.equal(seen(1000, 'not a time'), 1000);
});

test('a phone whose clock is behind stamps after the server time it has seen', async () => {
  const server = fakeServer(withList);
  const serverTime = '2026-12-02T08:00:00.000Z';
  const sent: Action[] = [];
  const transport: SyncTransport = {
    push: async (actions) => {
      sent.push(...actions);
      return { ...(await server.push(actions)), clock: serverTime };
    },
    pull: async (since) => ({ ...(await server.pull(since)), clock: serverTime }),
  };
  const storage = memoryStorage();
  // The phone thinks it is 2020.
  const phone = new SyncEngine({ storage, transport, newUid: uid, now: () => new Date('2020-01-01T00:00:00Z') });
  await phone.sync();
  const milk = await phone.apply('entry.create', { list_uid: GROCERIES, name: 'Milk' });
  await phone.apply('entry.update', { done: true }, milk);
  await phone.sync();
  assert.deepEqual(
    sent.map((a) => a.at),
    ['2026-12-02T08:00:00.001Z', '2026-12-02T08:00:00.002Z'],
  );
  // The clock is saved with the copy, so a restart does not stamp behind it either.
  const again = new SyncEngine({ storage, transport, newUid: uid, now: () => new Date('2020-01-01T00:00:00Z') });
  await again.load();
  await again.apply('entry.update', { note: 'lactose free' }, milk);
  await again.sync();
  assert.equal(sent.at(-1)?.at, '2026-12-02T08:00:00.003Z');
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
  assert.equal(phone.view.stock.s.quantity, 0); // used up, still in the fridge until removed
  const shown = Object.values(phone.view.entries);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].reason, 'used_up');
  server.setOffline(false);
  await phone.sync();
  assert.deepEqual(Object.keys(phone.view.entries), [shown[0].uid]);
});

test('a used-up row is filled again by the next one bought, and goes when removed', async () => {
  const server = fakeServer((t) => {
    t.places.p = { uid: 'p', name: 'Fridge', kind: 'place', parent_uid: null, icon: 'milk', colour: 'sky', label_code: null, check_every_days: null, last_checked_at: null, position: 0 };
    t.products.m = { uid: 'm', name: 'Milk 1 l', barcode: null, brand: null, category: 'Dairy', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
    t.stock.s = { uid: 's', product_uid: 'm', place_uid: 'p', quantity: 0, unit: 'pcs', expires_on: '2030-01-01', opened_on: null };
  });
  const phone = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  await phone.sync();
  server.setOffline(true);
  await phone.apply('stock.add', { product_uid: 'm', place_uid: 'p', quantity: 2, expires_on: '2030-02-01' });
  assert.deepEqual(Object.keys(phone.view.stock), ['s']);
  assert.equal(phone.view.stock.s.quantity, 2);
  assert.equal(phone.view.stock.s.expires_on, '2030-02-01');
  await phone.apply('stock.delete', {}, 's');
  assert.equal(phone.view.stock.s, undefined);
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

test('the scanner finds codes on the phone first and does not wait for a server known to be down (#237)', async () => {
  const { createOfflineClient } = await import('./sync/local.ts');
  const server = fakeServer((t) => {
    t.places.p = { uid: 'p', id: 7, name: 'Fridge', kind: 'place', parent_uid: null, icon: 'milk', colour: 'sky', label_code: 'FDX-1', check_every_days: null, last_checked_at: null, position: 0 };
    t.products.m = { uid: 'm', id: 3, name: 'Milk 1 l', barcode: '7610000000000', brand: null, category: 'Dairy', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
    t.products.u = { uid: 'u', id: 4, name: 'Peanut butter', barcode: '036000291452', brand: null, category: 'Other', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
    t.stock.s = { uid: 's', id: 9, product_uid: 'm', place_uid: 'p', quantity: 2, unit: 'pcs', expires_on: null, opened_on: null };
  });
  const engine = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const asked: string[] = [];
  const unreachable = new Proxy({}, { get: (_t, key) => () => { asked.push(String(key)); return Promise.reject(new TypeError('Network request failed')); } });
  const api = createOfflineClient(unreachable as never, engine);
  await engine.sync();

  // On the phone: answered without the server, also a UPC-A saved as read and scanned as EAN-13.
  assert.equal((await api.byBarcode('0036000291452')).name, 'Peanut butter');
  const check = await api.checkBarcode('7610000000000');
  assert.equal(check.product.id, 3);
  assert.equal(check.in_history, false);
  assert.equal(check.stock[0].quantity, 2);
  assert.deepEqual(asked, []);

  // The server is down: the Check view comes from the copy, and a new code fails at once.
  server.setOffline(true);
  await engine.sync();
  assert.equal(engine.status.online, false);
  assert.equal((await api.checkProduct(3)).product.name, 'Milk 1 l');
  await assert.rejects(api.byBarcode('4000000000006'), (e: { code?: string }) => e.code === 'offline');
  // Checking only looks at the household's products, so an unknown code is unknown on the phone too.
  await assert.rejects(api.checkBarcode('4000000000006'), (e: { status?: number }) => e.status === 404);
  assert.deepEqual(asked, []);
});

test('prices, list totals and store match work offline (#259)', async () => {
  const { createOfflineClient } = await import('./sync/local.ts');
  const server = fakeServer((t) => {
    t.lists.l = { uid: 'l', id: 1, name: 'Groceries', position: 0, auto_store: true, store_uids: [] };
    t.chains.c = { uid: 'c', id: 1, name: 'Coop', colour: 'mint' };
    t.stores.s = { uid: 's', id: 1, chain_uid: 'c', name: 'Bern', own_aisles: false, latitude: null, longitude: null };
    t.aisles.a = { uid: 'a', id: 1, chain_uid: 'c', store_uid: null, name: 'Dairy', position: 0, categories: ['Dairy'] };
    t.products.m = { uid: 'm', id: 3, name: 'Milk 1 l', barcode: '7610000000000', brand: null, category: 'Dairy', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
    t.products.y = { uid: 'y', id: 4, name: 'Yoghurt', barcode: null, brand: null, category: 'Dairy', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
    t.prices.p1 = { uid: 'p1', id: 1, product_uid: 'm', store_uid: 's', chain_uid: 'c', amount_cents: 150, currency: 'CHF', seen_on: '2026-11-20', discounted: false, source: 'manual' };
    t.history.h = { uid: 'h', id: 1, product_uid: 'y', first_seen_at: '2026-09-01T00:00:00Z', last_added_at: '2026-10-01T00:00:00Z', times_added: 3, last_bought_at: null, never_buy: false, never_buy_by: null, never_buy_at: null };
    t.entries.e = { uid: 'e', id: 1, list_uid: 'l', product_uid: 'm', chain_uid: null, name: 'Milk 1 l', note: '', category: 'Dairy', done: false, reason: 'manual', amount: 2, unit: 'pcs' };
  });
  const engine = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const keep = memoryStorage();
  let serverAnswers = true;
  const online = new Proxy({}, {
    get: (_t, key) => async () => {
      if (key !== 'productPrices' || !serverAnswers) throw new TypeError('Network request failed');
      return { open_prices: [{ id: 9, amount_cents: 210, currency: 'CHF', seen_on: '2026-11-01', discounted: false, shop: 'Migros', city: 'Bern' }] };
    },
  });
  const api = createOfflineClient(online as never, engine, { today: () => new Date('2026-12-05T10:00:00Z'), keep });
  await engine.sync();

  // Online once: the Open Prices answer is kept on the phone.
  let milk = await api.productPrices(3);
  assert.deepEqual(milk.estimates.map((e) => [e.label, e.amount_cents, e.source]), [['Coop Bern', 150, 'own'], ['Migros', 210, 'open_prices']]);
  assert.equal(milk.attribution, 'Open Prices, Open Food Facts (ODbL)');

  // Offline: a new price on sale, and everything worked out on the phone.
  serverAnswers = false;
  server.setOffline(true);
  await engine.sync();
  const added = await api.addPrice(3, { amount_cents: 170, store_id: 1, seen_on: '2026-12-04', discounted: true });
  assert.equal(added.chain_id, 1);
  milk = await api.productPrices(3);
  assert.equal(milk.estimates[0].amount_cents, 160); // median of 1.50 and 1.70
  assert.equal(milk.open_prices.length, 1);
  assert.deepEqual(await api.listTotal(1, 1), { list_id: 1, store_id: 1, currency: 'CHF', total_cents: 320, priced: 1, missing: 0 });
  // Milk is on the list, so only the liked yoghurt in the walked Dairy aisle comes up.
  assert.deepEqual((await api.storeMatch(1, 1)).map((m) => [m.product.name, m.reason, m.aisle]), [['Yoghurt', 'in_aisle', 'Dairy']]);
  await api.deletePrice(added.id);
  assert.equal((await api.productPrices(3)).prices.length, 1);

  server.setOffline(false);
  await engine.sync();
  assert.equal(engine.status.pending, 0);
  assert.deepEqual(Object.values(server.tables.prices).map((p) => p.amount_cents), [150]);
});

test('reminders are worked out on the phone, dismissed and switched offline (#260)', async () => {
  const { createOfflineClient } = await import('./sync/local.ts');
  const { notifyFrom, quiet } = await import('./sync/reminding.ts');
  const server = fakeServer((t) => {
    t.places.f = { uid: 'f', id: 1, name: 'Fridge', kind: 'place', parent_uid: null, icon: 'fridge', colour: 'mint', label_code: null, check_every_days: 7, last_checked_at: '2026-12-04T08:00:00+00:00', position: 0 };
    t.places.c = { uid: 'c', id: 2, name: 'Cellar', kind: 'place', parent_uid: null, icon: 'jar', colour: 'mint', label_code: null, check_every_days: 7, last_checked_at: null, position: 1 };
    t.products.m = { uid: 'm', id: 3, name: 'Milk', barcode: null, brand: null, category: 'Dairy', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
    t.products.r = { uid: 'r', id: 4, name: 'Red Bull', barcode: null, brand: null, category: 'Drinks', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
    t.stock.s1 = { uid: 's1', id: 1, product_uid: 'm', place_uid: 'f', quantity: 1, unit: 'pcs', expires_on: '2026-12-06', opened_on: null };
    t.stock.s2 = { uid: 's2', id: 2, product_uid: 'r', place_uid: 'f', quantity: 0, unit: 'pcs', expires_on: null, opened_on: null };
    // Shown by an older app already: not shown again.
    t.reminders.x = { uid: 'x', id: 1, user_id: 7, key: 'out:product:r', kind: 'out', title: 'Red Bull', detail: {}, created_at: '2026-12-04T08:00:00+00:00', notified_at: '2026-12-04T08:00:00+00:00', dismissed_at: null, resolved_at: null };
  });
  const engine = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const keep = memoryStorage();
  const unreachable = new Proxy({}, { get: () => () => Promise.reject(new TypeError('Network request failed')) });
  const api = createOfflineClient(unreachable as never, engine, {
    today: () => new Date('2026-12-05T10:00:00Z'), keep, me: async () => ({ id: 7, display_name: 'Sam' }),
  });
  await engine.sync();
  server.setOffline(true);

  const open = await api.reminders();
  assert.deepEqual(open.reminders.map((r) => [r.kind, r.title, r.detail.product_id ?? r.detail.place_id]), [['expiring', 'Milk', 3], ['out', 'Red Bull', 4], ['check', 'Cellar', 2]]);
  assert.equal(open.reminders[0].detail.days_left, 1);
  assert.deepEqual(open.settings.kinds, ['expired', 'expiring', 'out', 'low', 'check']);

  // The first look shows what nobody was told yet; the next one nothing new.
  assert.deepEqual((await api.notifyReminders()).reminders.map((r) => r.title), ['Milk', 'Cellar']);
  assert.deepEqual((await api.notifyReminders()).reminders, []);

  await api.dismissReminder(open.reminders[0]);
  const settings = await api.setReminderSettings({ kinds: ['expired', 'expiring', 'out', 'low'] });
  assert.deepEqual(settings.kinds, ['expired', 'expiring', 'out', 'low']);
  assert.deepEqual((await api.reminders()).reminders.map((r) => r.title), ['Red Bull']);

  server.setOffline(false);
  await engine.sync();
  assert.equal(engine.status.pending, 0);
  const mine = Object.values(server.tables.reminders).find((r) => r.key === 'expiring:stock:s1:2026-12-06');
  assert.ok(mine?.dismissed_at);
  assert.deepEqual(Object.values(server.tables.reminder_settings).map((r) => [r.user_id, r.kinds.length]), [[7, 4]]);

  // Quiet hours hold them back (22:00-07:00 spans midnight); the daily summary comes once after its time.
  assert.equal(quiet({ quiet_from: '22:00', quiet_until: '07:00' }, new Date(2026, 11, 5, 23, 30)), true);
  assert.equal(quiet({ quiet_from: '22:00', quiet_until: '07:00' }, new Date(2026, 11, 5, 12, 0)), false);
  const one = [{ key: 'out:product:r', kind: 'out' as const, title: 'Red Bull', detail: {}, row: undefined }];
  const cfg = { kinds: [], expiring_days: 2, quiet_from: null, quiet_until: null, digest_at: '08:00' };
  assert.equal(notifyFrom(one, cfg, { shown: [], last_digest: null }, new Date(2026, 11, 5, 7, 0)).digest, null);
  const daily = notifyFrom(one, cfg, { shown: [], last_digest: null }, new Date(2026, 11, 5, 9, 0));
  assert.equal(daily.digest?.total, 1);
  assert.equal(notifyFrom(one, cfg, daily.state, new Date(2026, 11, 5, 18, 0)).digest, null);
});

test('store cards are added, edited and removed offline (#261)', async () => {
  const { createOfflineClient } = await import('./sync/local.ts');
  const server = fakeServer((t) => {
    t.chains.c = { uid: 'c', id: 1, name: 'Coop', colour: 'mint' };
    t.cards.k = { uid: 'k', id: 5, user_id: 8, name: 'Home card', chain_uid: null, number: 'AB-1', format: 'code128', shared: true };
  });
  const engine = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const unreachable = new Proxy({}, { get: () => () => Promise.reject(new TypeError('Network request failed')) });
  const api = createOfflineClient(unreachable as never, engine, { me: async () => ({ id: 7, display_name: 'Sam' }) });
  await engine.sync();
  server.setOffline(true);

  const card = await api.createCard({ name: 'Sample card', number: ' 2099000000006 ', format: 'ean13', chain_id: 1, shared: false });
  assert.deepEqual([card.number, card.chain_name, card.mine], ['2099000000006', 'Coop', true]);
  await assert.rejects(api.createCard({ name: 'Bad', number: '123', format: 'ean13', chain_id: null, shared: false }), /13 digits/);
  // Someone else's shared card: shown, not changed.
  await assert.rejects(api.updateCard(5, { name: 'Mine now' }), /Only who added/);
  const edited = await api.updateCard(card.id, { name: 'Sample card 2', chain_id: null, shared: true });
  assert.deepEqual([edited.name, edited.chain_id, edited.shared], ['Sample card 2', null, true]);
  assert.deepEqual((await api.cards()).map((c) => [c.name, c.mine]), [['Home card', false], ['Sample card 2', true]]);

  server.setOffline(false);
  await engine.sync();
  assert.equal(engine.status.pending, 0);
  const sent = Object.values(server.tables.cards).find((c) => c.name === 'Sample card 2');
  assert.deepEqual([sent?.user_id, sent?.shared, sent?.chain_uid], [7, true, null]);
  await api.deleteCard((await api.cards())[1].id);
  await engine.sync();
  assert.deepEqual(Object.values(server.tables.cards).map((c) => c.name), ['Home card']);
});

test('a photo taken offline is kept and shown, kept photos replace their addresses (#262)', async () => {
  const { createOfflineClient } = await import('./sync/local.ts');
  const server = fakeServer((t) => {
    t.products.m = { uid: 'm', id: 3, name: 'Milk', barcode: null, brand: null, category: 'Dairy', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual', image_url: 'https://home.example/api/photos/a.jpg' };
    t.products.y = { uid: 'y', id: 4, name: 'Yoghurt', barcode: null, brand: null, category: 'Dairy', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
  });
  const engine = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const unreachable = new Proxy({}, { get: () => () => Promise.reject(new TypeError('Network request failed')) });
  const waiting: Record<string, string> = {};
  const photos = {
    uri: (url: string | null, productUid: string) => waiting[productUid] ?? (url === 'https://home.example/api/photos/a.jpg' ? 'file:///photos/a.jpg' : url),
    keep: async (productUid: string) => {
      waiting[productUid] = `file:///photos/${productUid}.jpg`;
      return true;
    },
  };
  const api = createOfflineClient(unreachable as never, engine, { photos });
  await engine.sync();
  server.setOffline(true);
  assert.equal((await api.product(3)).image_url, 'file:///photos/a.jpg');
  const p = await api.uploadPhoto(4, new FormData());
  assert.equal(p.image_url, 'file:///photos/y.jpg');
  assert.equal((await api.product(4)).image_url, 'file:///photos/y.jpg');
});

test('labels, item suggestions, grouping and the item export work offline (#263)', async () => {
  const { createOfflineClient } = await import('./sync/local.ts');
  const product = (u: string, id: number, name: string, extra: Partial<Tables['products'][string]> = {}) => ({
    uid: u, id, name, barcode: null, brand: null, category: 'Other', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual', ...extra,
  });
  const type = (u: string, id: number, name_de: string, name_en: string, extra: Partial<Tables['types'][string]> = {}) => ({
    uid: u, id, key: null, name_de, name_en, category: 'Dairy', icon: null, colour: null, off_tags: [], form: null, min_stock: 0,
    auto_list: true, list_uid: null, preferred_product_uid: null, hidden: false, ...extra,
  });
  const server = fakeServer((t) => {
    t.places.f = { uid: 'f', id: 1, name: 'Fridge', kind: 'place', parent_uid: null, icon: 'fridge', colour: 'mint', label_code: 'abcd2345', check_every_days: null, last_checked_at: null, position: 0 };
    t.places.b = { uid: 'b', id: 2, name: 'Box 1', kind: 'box', parent_uid: 'f', icon: 'jar', colour: 'mint', label_code: null, check_every_days: null, last_checked_at: null, position: 0 };
    t.types.milk = type('milk', 1, 'Milch', 'Milk', { key: 'milk', off_tags: ['en:dairies', 'en:milks'] });
    t.types.uht = { ...type('uht', 2, 'UHT-Milch', 'UHT milk'), times_listed: 4 } as Tables['types'][string];
    t.types.mayo = { ...type('mayo', 3, 'Mayonnaise', 'Mayonnaise', { category: 'Sauces' }), times_listed: 1 } as Tables['types'][string];
    t.products.u = product('u', 10, 'Long life milk', { type_uid: 'uht', category: 'Dairy', off_categories: ['en:dairies', 'en:milks', 'en:uht-milks'] });
    t.products.a = product('a', 11, 'Drink UHT 1 l', { off_categories: ['en:dairies', 'en:milks', 'en:uht-milks'] });
    t.products.w = product('w', 12, 'Whole milk', { off_categories: ['en:dairies', 'en:milks'] });
    t.products.t = product('t', 13, 'Thomy Mayonnaise');
    t.products.x = product('x', 14, 'Batteries');
  });
  const engine = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const unreachable = new Proxy({}, { get: () => () => Promise.reject(new TypeError('Network request failed')) });
  const api = createOfflineClient(unreachable as never, engine);
  await engine.sync();
  server.setOffline(true);

  // The deepest shared category wins, at the same depth what the household did (UHT milk) before the catalog
  // (Milk); else an item name in the product name.
  const suggested = await api.typeSuggestions();
  assert.deepEqual(suggested.map((r) => [r.product.name, r.type.name_en]), [['Drink UHT 1 l', 'UHT milk'], ['Thomy Mayonnaise', 'Mayonnaise'], ['Whole milk', 'UHT milk']]);
  const grouped = await api.assignTypes([{ product_id: 11, type_id: 2 }, { product_id: 13, type_id: 3 }]);
  assert.deepEqual(grouped.map((p) => [p.type_id, p.category]), [[2, 'Dairy'], [3, 'Sauces']]);
  assert.deepEqual((await api.typeSuggestions()).map((r) => r.product.name), ['Whole milk']);

  const labels = await api.makeLabels([1, 2]);
  assert.equal(labels[0].label_code, 'abcd2345'); // keeps its code
  assert.match(labels[1].label_code ?? '', /^[2-9a-hjkmnp-z]{8}$/);

  const exported = (await api.exportCustomTypes()).items;
  assert.deepEqual(exported.map((x) => [x.key, x.product_count, x.seen_off_categories]), [['uht_milk', 2, ['en:uht-milks']], ['mayonnaise', 1, []]]);

  server.setOffline(false);
  await engine.sync();
  assert.equal(engine.status.pending, 0);
  assert.equal(server.tables.places.b.label_code, labels[1].label_code);
  assert.equal(server.tables.products.a.type_uid, 'uht');
});

test('stores, aisles and brands are edited offline and reach the server (#258)', async () => {
  const { createOfflineClient } = await import('./sync/local.ts');
  const server = fakeServer((t) => {
    t.lists.l = { uid: 'l', id: 1, name: 'Groceries', position: 0, auto_store: true, store_uids: [] };
    t.chains.c = { uid: 'c', id: 1, name: 'Migros', colour: 'mint' };
    t.aisles.a1 = { uid: 'a1', id: 1, chain_uid: 'c', store_uid: null, name: 'Fruit', position: 0, categories: ['Fruit'] };
    t.aisles.a2 = { uid: 'a2', id: 2, chain_uid: 'c', store_uid: null, name: 'Dairy', position: 1, categories: ['Dairy'] };
  });
  const engine = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const unreachable = new Proxy({}, { get: () => () => Promise.reject(new TypeError('Network request failed')) });
  const api = createOfflineClient(unreachable as never, engine);
  await engine.sync();
  server.setOffline(true);

  // A new chain with the same name is the one there is.
  assert.equal((await api.createChain('migros')).id, 1);
  const branch = await api.createStore({ name: 'Bern', chain_id: 1 });
  assert.ok(branch.id < 0);
  assert.deepEqual((await api.setListStores(1, [branch.id])).map((x) => x.label), ['Migros Bern']);
  assert.deepEqual((await api.list(1)).stores.map((x) => x.id), [branch.id]);

  // Own aisles for the branch, then a new one with a category taken from another aisle.
  const own = await api.customiseStore(branch.id);
  assert.deepEqual(own.aisles.map((a) => a.name), ['Fruit', 'Dairy']);
  const bakery = await api.createAisle({ store_id: branch.id, name: 'Bakery', categories: ['Bakery', 'Dairy'] });
  let detail = await api.store(branch.id);
  assert.deepEqual(detail.aisles.map((a) => [a.name, a.categories]), [['Fruit', ['Fruit']], ['Dairy', []], ['Bakery', ['Bakery', 'Dairy']]]);
  await api.orderAisles([bakery.id, ...detail.aisles.filter((a) => a.id !== bakery.id).map((a) => a.id)]);
  await api.placeItem({ store_id: branch.id, item: 'Rivella  Red', aisle_name: 'Bakery' });
  detail = await api.store(branch.id);
  assert.deepEqual(detail.aisles.map((a) => a.name), ['Bakery', 'Fruit', 'Dairy']);
  assert.deepEqual(detail.placements.map((p) => p.item), ['rivella red']);

  // A brand sold only at Migros.
  const brand = await api.createBrand('M-Budget');
  assert.deepEqual((await api.updateBrand(brand.id, { chain_ids: [1] })).chain_ids, [1]);
  assert.deepEqual((await api.chainOnly(1)).map((o) => [o.kind, o.name]), [['brand', 'M-Budget']]);
  assert.deepEqual((await api.brands()).map((b) => b.name), ['M-Budget']);

  // Everything reaches the server once it is back.
  server.setOffline(false);
  await engine.sync();
  assert.equal(engine.status.pending, 0);
  assert.equal(engine.status.problems.length, 0);
  assert.equal(Object.values(server.tables.chains).length, 1);
  const st = Object.values(server.tables.stores)[0];
  assert.equal(st.own_aisles, true);
  assert.deepEqual(server.tables.lists.l.store_uids, [st.uid]);
  assert.deepEqual(Object.values(server.tables.aisles).filter((a) => a.store_uid === st.uid).sort((a, b) => a.position - b.position).map((a) => a.name), ['Bakery', 'Fruit', 'Dairy']);

  // Back to the chain's aisles.
  assert.deepEqual((await api.inheritStore(branch.id)).aisles.map((a) => a.name), ['Fruit', 'Dairy']);
});

test('the phone hands out every product, not only the first 1000 (#257)', async () => {
  const { createOfflineClient } = await import('./sync/local.ts');
  const server = fakeServer((t) => {
    for (let i = 0; i < 1200; i++) {
      t.products[`p${i}`] = { uid: `p${i}`, id: i + 1, name: `Product ${String(i).padStart(4, '0')}`, barcode: null, brand: null, category: 'Other', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
    }
  });
  const engine = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const unreachable = new Proxy({}, { get: () => () => Promise.reject(new TypeError('Network request failed')) });
  const api = createOfflineClient(unreachable as never, engine);
  await engine.sync();
  assert.equal((await api.products()).length, 1200);
  assert.equal((await api.products('product 11')).length, 50); // a search is still cut short
});

test('a copy from an app without the history tables pulls everything once (#256)', async () => {
  const storage = memoryStorage();
  const { history: _h, ratings: _r, ...older } = emptyTables();
  storage.data.set('fooddex.sync.v1', JSON.stringify({ cursor: 42, tables: older, queue: [], sent: [], aliases: {}, problems: [], lastSync: null }));
  const engine = new SyncEngine({ storage, transport: fakeServer() });
  await engine.load();
  assert.equal(engine.cursor, 0);
  assert.deepEqual(engine.view.history, {});
});

test('buy history, ratings and never-buy work offline and reach the server (#256)', async () => {
  const { createOfflineClient } = await import('./sync/local.ts');
  const server = fakeServer((t) => {
    t.places.p = { uid: 'p', id: 7, name: 'Fridge', kind: 'place', parent_uid: null, icon: 'milk', colour: 'sky', label_code: null, check_every_days: null, last_checked_at: null, position: 0 };
    t.products.m = { uid: 'm', id: 3, name: 'Dijon mustard', barcode: '7610000000000', brand: 'Thomy', category: 'Sauces', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
    t.products.n = { uid: 'n', id: 4, name: 'Grainy mustard', barcode: null, brand: null, category: 'Sauces', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
    t.history.h = { uid: 'h', id: 1, product_uid: 'n', first_seen_at: '2026-09-01T00:00:00Z', last_added_at: '2026-10-01T00:00:00Z', times_added: 3, last_bought_at: null, never_buy: false, never_buy_by: null, never_buy_at: null };
    t.ratings.r = { uid: 'r', id: 1, history_uid: 'h', user_id: 2, user_name: 'Sam', stars: 5, note: 'Great', updated_at: '2026-10-02T00:00:00Z' };
  });
  const engine = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const unreachable = new Proxy({}, { get: () => () => Promise.reject(new TypeError('Network request failed')) });
  const api = createOfflineClient(unreachable as never, engine, {
    today: () => new Date('2026-12-03T10:00:00Z'),
    me: async () => ({ id: 1, display_name: 'Alex' }),
  });
  await engine.sync();
  server.setOffline(true);

  // Someone else's rating and the history come from the copy.
  const grainy = await api.checkProduct(4);
  assert.equal(grainy.in_history, true);
  assert.equal(grainy.average_stars, 5);
  assert.deepEqual(grainy.ratings.map((r) => [r.user_name, r.mine]), [['Sam', false]]);
  // Liked, put away two months ago and none at home: buy again.
  assert.deepEqual((await api.buyAgain()).map((p) => p.name), ['Grainy mustard']);
  // A new mustard finds the one already rated.
  assert.deepEqual((await api.similarProducts(3)).map((h) => h.product.name), ['Grainy mustard']);

  // Rating, never-buy and putting it in stock, all offline.
  let dijon = await api.rateProduct(3, { stars: 2, note: ' too sharp ' });
  assert.equal(dijon.in_history, true);
  assert.deepEqual([dijon.my_rating?.stars, dijon.my_rating?.note], [2, 'too sharp']);
  dijon = await api.setNeverBuy(3, true);
  assert.deepEqual([dijon.never_buy, dijon.never_buy_by], [true, 'Alex']);
  await api.addStock({ product_id: 3, place_id: 7 });
  assert.equal((await api.checkProduct(3)).times_added, 1);
  assert.deepEqual((await api.history('', { never_buy: true })).map((h) => h.product.name), ['Dijon mustard']);
  assert.deepEqual((await api.history('grainy')).map((h) => h.product.name), ['Grainy mustard']);

  // Sent once the server is back: one history row for the product, with the rating on it.
  server.setOffline(false);
  await engine.sync();
  assert.equal(engine.status.pending, 0);
  const rows = Object.values(server.tables.history).filter((h) => h.product_uid === 'm');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].never_buy, true);
  assert.deepEqual(Object.values(server.tables.ratings).filter((r) => r.history_uid === rows[0].uid).map((r) => r.stars), [2]);

  // Clearing the rating removes it.
  dijon = await api.rateProduct(3, { stars: null, note: null });
  assert.equal(dijon.my_rating, null);
});

test('adding a second one of the same thing answers with the batch it joined', async () => {
  const { createOfflineClient } = await import('./sync/local.ts');
  const server = fakeServer((t) => {
    t.places.p = { uid: 'p', id: 7, name: 'Fridge', kind: 'place', parent_uid: null, icon: 'milk', colour: 'sky', label_code: null, check_every_days: null, last_checked_at: null, position: 0 };
    t.products.m = { uid: 'm', id: 3, name: 'Milk 1 l', barcode: '7610000000000', brand: null, category: 'Dairy', icon: null, colour: null, min_stock: 0, list_uid: null, source: 'manual' };
  });
  const engine = new SyncEngine({ storage: memoryStorage(), transport: server, newUid: uid });
  const unreachable = new Proxy({}, { get: () => () => Promise.reject(new TypeError('Network request failed')) });
  const api = createOfflineClient(unreachable as never, engine, { today: () => new Date('2026-11-29T10:00:00Z') });
  await engine.sync();
  server.setOffline(true);

  const first = await api.addStock({ product_id: 3, place_id: 7 });
  assert.equal(first.quantity, 1);
  const second = await api.addStock({ product_id: 3, place_id: 7 });
  assert.equal(second.id, first.id);
  assert.equal(second.quantity, 2);
});

// Item types

const typeRow = (uid: string, name_de: string, name_en: string, extra: Partial<Tables['types'][string]> = {}): Tables['types'][string] => ({
  uid,
  key: name_en.toLowerCase(),
  name_de,
  name_en,
  category: 'Dairy',
  icon: 'milk',
  colour: null,
  off_tags: [],
  form: null,
  min_stock: 0,
  auto_list: true,
  list_uid: null,
  preferred_product_uid: null,
  hidden: false,
  ...extra,
});
const productRow = (uid: string, name: string, type_uid: string | null, extra: Partial<Tables['products'][string]> = {}): Tables['products'][string] => ({
  uid,
  name,
  barcode: null,
  brand: null,
  category: 'Dairy',
  icon: null,
  colour: null,
  min_stock: 0,
  auto_list: type_uid ? false : true,
  list_uid: null,
  source: 'manual',
  type_uid,
  ...extra,
});
const action = <T extends Action['type']>(type: T, u: string, data: Extract<Action, { type: T }>['data'] | Action['data']): Action =>
  ({ id: uid(), type, uid: u, data, at: '2026-11-29T10:00:00Z' }) as Action;

function kitchen(): Tables {
  const t = emptyTables();
  t.lists.l = { uid: 'l', name: 'Groceries', position: 0, auto_store: true, store_uids: [] };
  t.places.p = { uid: 'p', name: 'Fridge', kind: 'place', parent_uid: null, icon: 'milk', colour: 'sky', label_code: null, check_every_days: null, last_checked_at: null, position: 0 };
  t.types.milk = typeRow('milk', 'Milch', 'Milk');
  t.types.mayo = typeRow('mayo', 'Mayonnaise', 'Mayonnaise', { category: 'Spices and sauces' });
  t.products.whole = productRow('whole', 'Whole milk 1 l', 'milk');
  t.products.uht = productRow('uht', 'UHT milk 1 l', 'milk');
  t.products.thomy = productRow('thomy', 'Thomy Mayonnaise', 'mayo', { auto_list: true, labels: ['en:organic', 'en:eu-organic'] });
  return t;
}
const stockRow = (u: string, product_uid: string, quantity = 1) => ({
  uid: u,
  product_uid,
  place_uid: 'p',
  quantity,
  unit: 'pcs',
  expires_on: null,
  opened_on: null,
});

test('a typed "milk" is the Milk item and merges with "Milch"', () => {
  const t = kitchen();
  const aliases: Record<string, string> = {};
  applyLocal(t, action('entry.create', 'e1', { list_uid: 'l', name: 'Milch' }), aliases);
  applyLocal(t, action('entry.create', 'e2', { list_uid: 'l', name: 'milk', note: '2 l' }), aliases);
  assert.equal(t.entries.e1.type_uid, 'milk');
  assert.equal(t.entries.e1.category, 'Dairy');
  assert.equal(t.entries.e1.note, '2 l');
  assert.equal(aliases.e2, 'e1');
});

test('any milk counts: the type goes on the list only when none is left', () => {
  const t = kitchen();
  t.stock.a = stockRow('a', 'whole');
  t.stock.b = stockRow('b', 'uht');
  applyLocal(t, action('stock.use', 'a', { amount: 1, entry_uid: 'e1' }), {});
  assert.equal(t.entries.e1, undefined);
  applyLocal(t, action('stock.use', 'b', { amount: 1, entry_uid: 'e2' }), {});
  assert.equal(t.entries.e2.type_uid, 'milk');
  assert.equal(t.entries.e2.name, 'Milch');
  assert.equal(t.entries.e2.product_uid, null);
});

test('offline, the last open milk below the fill level puts Milk on the list (#92)', () => {
  const t = kitchen();
  t.types.milk = { ...t.types.milk, min_fill: 30 };
  t.stock.a = { ...stockRow('a', 'whole'), fill_percent: 25 };
  t.stock.b = stockRow('b', 'uht');
  applyLocal(t, action('stock.use', 'b', { amount: 1, entry_uid: 'e1' }), {});
  assert.equal(t.entries.e1.type_uid, 'milk');
  assert.equal(t.entries.e1.reason, 'restock');
});

test("a product's own rule links that exact product, with its shown labels", () => {
  const t = kitchen();
  t.products.light = productRow('light', 'Mayonnaise light', 'mayo');
  t.stock.a = stockRow('a', 'thomy');
  t.stock.b = stockRow('b', 'light');
  applyLocal(t, action('stock.use', 'a', { amount: 1, entry_uid: 'e1' }), {});
  assert.equal(t.entries.e1.type_uid, 'mayo');
  assert.equal(t.entries.e1.product_uid, 'thomy');
  assert.deepEqual(t.entries.e1.labels, ['en:organic']);
});

test('bringing any milk home ticks off Milk, but not an entry that wants another product', () => {
  const t = kitchen();
  t.entries.any = { uid: 'any', list_uid: 'l', product_uid: null, type_uid: 'milk', chain_uid: null, name: 'Milch', note: '', category: 'Dairy', done: false, reason: 'manual' };
  t.entries.mayo = { uid: 'mayo', list_uid: 'l', product_uid: 'thomy', type_uid: 'mayo', chain_uid: null, name: 'Mayonnaise', note: '', category: 'Dairy', done: false, reason: 'manual' };
  t.products.light = productRow('light', 'Mayonnaise light', 'mayo');
  applyLocal(t, action('stock.add', 's1', { product_uid: 'uht', place_uid: 'p' }), {});
  applyLocal(t, action('stock.add', 's2', { product_uid: 'light', place_uid: 'p' }), {});
  assert.equal(t.entries.any.done, true);
  assert.equal(t.entries.mayo.done, false);
});

test('putting a product into a type hands restocking to the type', () => {
  const t = kitchen();
  t.products.loose = productRow('loose', 'Milk from the farm', null);
  applyLocal(t, action('product.update', 'loose', { type_uid: 'milk' }), {});
  assert.equal(t.products.loose.type_uid, 'milk');
  assert.equal(t.products.loose.auto_list, false);
  applyLocal(t, action('product.create', 'kept', { name: 'Coffee', type_uid: 'milk', min_stock: 2 }), {});
  assert.equal(t.products.kept.auto_list, true);
});

test('own items: created, merged by name, hidden or deleted', () => {
  const t = kitchen();
  const aliases: Record<string, string> = {};
  applyLocal(t, action('type.create', 'r1', { name_de: 'Rivella' }), aliases);
  applyLocal(t, action('type.create', 'r2', { name_de: 'rivella' }), aliases);
  assert.equal(t.types.r1.name_en, 'Rivella');
  assert.equal(aliases.r2, 'r1');
  applyLocal(t, action('type.update', 'r1', { icon: 'bottle', form: 'chilled' }), aliases);
  assert.equal(t.types.r1.icon, 'bottle');
  applyLocal(t, action('type.delete', 'r1', {}), aliases);
  assert.equal(t.types.r1, undefined);
  applyLocal(t, action('type.delete', 'milk', {}), aliases);
  assert.equal(t.types.milk.hidden, true);
  assert.equal(t.products.whole.type_uid, null);
});

test('an item is found by the names the household gives it, also offline', () => {
  const t = kitchen();
  applyLocal(t, action('type.update', 'milk', { own_aliases: ['Kuhsaft ', 'kuhsaft', 'Miuch'] }), {});
  assert.deepEqual(t.types.milk.own_aliases, ['Kuhsaft', 'Miuch']);
  assert.equal(typeNamed(Object.values(t.types), 'KUHSAFT')?.uid, 'milk');
  assert.ok(searchWords(t.types.milk).includes('Miuch'));
});

test('sections hold sub-categories and starter tags, and keep the order of their items, as on the server', () => {
  const t = emptyTables();
  t.stores.alt = { uid: 'alt', chain_uid: null, name: 'Altstadt', own_aisles: true, latitude: null, longitude: null };
  const aisle = (uid: string, position: number, categories: string[], more: object = {}) => {
    t.aisles[uid] = { uid, chain_uid: null, store_uid: 'alt', name: uid, position, categories, ...more };
  };
  aisle('pasta', 0, ['Pasta', 'Sauces/Pasta sauces'], { item_order: ['pastasauce'] });
  aisle('sauces', 1, ['Sauces']);
  aisle('tins', 2, ['Tins']);
  aisle('fish tins', 3, ['Tins/Tinned fish']);
  aisle('fondue', 4, [], { tags: ['fondue und raclette'] });
  const type = (uid: string, name_de: string, category: string, subcategory: string | null, more: object = {}) => {
    t.types[uid] = { uid, key: uid, name_de, name_en: uid, category, subcategory, icon: null, colour: null, off_tags: [], form: null, min_stock: 0, auto_list: true, list_uid: null, preferred_product_uid: null, hidden: false, ...more };
  };
  type('Spaghetti', 'Spaghetti', 'Pasta', 'Pasta/Long pasta');
  type('Pasta sauce', 'Pastasauce', 'Sauces', 'Sauces/Pasta sauces');
  type('Ketchup', 'Ketchup', 'Sauces', 'Sauces/Mustard, ketchup and mayo');
  type('Tuna', 'Thunfisch', 'Tins', 'Tins/Tinned fish');
  type('Raclette', 'Raclette', 'Cheese', 'Cheese/Swiss cheese', { catalog_tags: [{ key: 'fondue_raclette', en: 'Fondue and raclette', de: 'Fondue und Raclette' }] });
  const e = (id: number, name: string, form: string | null = null): EntryRow => ({
    uid: `e${id}`, id, list_uid: GROCERIES, product_uid: null, type_uid: name, chain_uid: null, name, note: '', category: t.types[name].category, form, done: false, reason: 'manual',
  });
  const entries = [e(1, 'Spaghetti'), e(2, 'Pasta sauce'), e(3, 'Ketchup'), e(4, 'Tuna', 'tinned'), e(5, 'Raclette')];
  assert.deepEqual(sortEntries(t, entries, t.stores.alt).map((g) => [g.title, g.entries.map((x) => x.name)]), [
    ['pasta', ['Pasta sauce', 'Spaghetti']], ['sauces', ['Ketchup']], ['fish tins', ['Tuna']], ['fondue', ['Raclette']],
  ]);
  // Moving the item: to a sub-category alone brings the category, to another category drops it.
  t.categories.c1 = { ...categoryRow('Cheese', 'Käse', 0), uid: 'c1' };
  t.categories.c2 = { ...categoryRow('Cheese/Swiss cheese', 'Schweizer Käse', 0), uid: 'c2', parent: 'Cheese' };
  applyLocal(t, action('type.update', 'Tuna', { subcategory: 'Cheese/Swiss cheese' }), {});
  assert.equal(t.types.Tuna.category, 'Cheese');
  applyLocal(t, action('type.update', 'Tuna', { category: 'Pasta' }), {});
  assert.equal(t.types.Tuna.subcategory, null);
  // An own sub-category: named under its category, gone with it from items and sections.
  applyLocal(t, action('category.create', 'own', { name_de: 'Vegan', parent: 'Cheese' }), {});
  assert.equal(t.categories.own.key, 'Cheese/Vegan');
  applyLocal(t, action('type.update', 'Raclette', { subcategory: 'Cheese/Vegan' }), {});
  applyLocal(t, action('aisle.update', 'sauces', { categories: ['Sauces', 'Cheese/Vegan'] }), {});
  applyLocal(t, action('category.delete', 'own', {}), {});
  assert.equal(t.types.Raclette.subcategory, null);
  assert.deepEqual(t.aisles.sauces.categories, ['Sauces']);
});

test('one category per item: moving a product moves its item, moving the item moves its products', () => {
  const t = kitchen();
  t.entries.any = { uid: 'any', list_uid: 'l', product_uid: null, type_uid: 'milk', chain_uid: null, name: 'Milch', note: '', category: 'Dairy', done: false, reason: 'manual' };
  applyLocal(t, action('product.update', 'whole', { category: 'Drinks' }), {});
  assert.equal(t.types.milk.category, 'Drinks');
  assert.equal(t.products.uht.category, 'Drinks');
  assert.equal(t.entries.any.category, 'Drinks');
  applyLocal(t, action('type.update', 'milk', { category: 'Dairy' }), {});
  assert.equal(t.products.whole.category, 'Dairy');
  applyLocal(t, action('product.update', 'uht', { type_uid: 'mayo' }), {});
  assert.equal(t.products.uht.category, 'Spices and sauces');
  applyLocal(t, action('product.create', 'loose', { name: 'Thing', category: 'Snacks' }), {});
  assert.equal(t.products.loose.category, 'Snacks');
});

test('frozen entries sort into Frozen', () => {
  const t = kitchen();
  t.entries.peas = { uid: 'peas', list_uid: 'l', product_uid: null, chain_uid: null, name: 'Peas', note: '', category: 'Fruit and veg', form: 'frozen', done: false, reason: 'manual' };
  assert.deepEqual(sortEntries(t, Object.values(t.entries), null).map((g) => g.title), ['Frozen']);
});

test('a copy saved before item types existed still loads', async () => {
  const storage = memoryStorage();
  const old = { cursor: 5, tables: { ...emptyTables(), types: undefined }, queue: [], sent: [], aliases: {}, problems: [], lastSync: null };
  await storage.set('fooddex.sync.v1', JSON.stringify(old));
  const engine = new SyncEngine({ storage, transport: fakeServer() });
  await engine.load();
  assert.deepEqual(engine.view.types, {});
});

const categoryRow = (key: string, name_de: string, position: number, starter = true) => ({
  uid: `c-${key}`,
  key,
  name_de,
  name_en: key,
  icon: null,
  colour: null,
  position,
  starter,
  hidden: false,
});

test('categories: typed names are keys, own ones are made, merged, ordered and deleted', () => {
  const t = kitchen();
  t.categories['c-Dairy'] = categoryRow('Dairy', 'Milchprodukte', 0);
  t.categories['c-Snacks'] = categoryRow('Snacks', 'Snacks', 1);
  t.categories['c-Other'] = categoryRow('Other', 'Sonstiges', 2);
  const aliases: Record<string, string> = {};
  applyLocal(t, action('product.create', 'gouda', { name: 'Gouda', category: 'milchprodukte' }), aliases);
  assert.equal(t.products.gouda.category, 'Dairy');

  applyLocal(t, action('category.create', 'party', { name_de: 'Party' }), aliases);
  applyLocal(t, action('category.create', 'party2', { name_de: 'party' }), aliases);
  assert.equal(aliases.party2, 'party');
  assert.equal(t.categories.party.position, 3);
  applyLocal(t, action('entry.create', 'balloons', { list_uid: 'l', name: 'Balloons', category: 'Party' }), aliases);
  applyLocal(t, action('entry.create', 'crisps', { list_uid: 'l', name: 'Crisps', category: 'Snacks' }), aliases);
  applyLocal(t, action('category.update', 'party', { position: 0 }), aliases);
  applyLocal(t, action('category.update', 'c-Snacks', { position: 5 }), aliases);
  assert.deepEqual(sortEntries(t, [t.entries.balloons, t.entries.crisps], null).map((g) => g.title), ['Party', 'Snacks']);

  applyLocal(t, action('category.delete', 'party', { into_uid: 'c-Snacks' }), aliases);
  assert.equal(t.categories.party, undefined);
  assert.equal(t.entries.balloons.category, 'Snacks');
  applyLocal(t, action('category.delete', 'c-Dairy', {}), aliases);
  assert.equal(t.categories['c-Dairy'].hidden, true);
  applyLocal(t, action('category.delete', 'c-Other', {}), aliases);
  assert.ok(t.categories['c-Other']);
});

test('stock keeps its package size: another size is another batch, fill shows until one is used', () => {
  const t = kitchen();
  t.products.whole = { ...t.products.whole, package_amount: 1, package_unit: 'l' };
  const aliases: Record<string, string> = {};
  applyLocal(t, action('stock.add', 'a', { product_uid: 'whole', place_uid: 'p' }), aliases);
  assert.equal(t.stock.a.package_amount, 1);
  assert.equal(t.stock.a.package_unit, 'l');
  applyLocal(t, action('stock.update', 'a', { fill_percent: 25 }), aliases);
  applyLocal(t, action('stock.add', 'b', { product_uid: 'whole', place_uid: 'p' }), aliases);
  assert.equal(aliases.b, 'a');
  assert.equal(t.stock.a.quantity, 2);
  assert.equal(t.stock.a.fill_percent, 25);
  applyLocal(t, action('stock.add', 'c', { product_uid: 'whole', place_uid: 'p', package_amount: 5, package_unit: 'dl' }), aliases);
  assert.equal(t.stock.c.package_amount, 5);
  applyLocal(t, action('stock.use', 'a', { amount: 1 }), aliases);
  assert.equal(t.stock.a.quantity, 1);
  assert.equal(t.stock.a.fill_percent, null);
  applyLocal(t, action('stock.update', 'c', { package_amount: null }), aliases);
  assert.equal(t.stock.c.package_unit, null);
});

test('merging two open packages: what fits goes in, an emptied one is used up', () => {
  const t = kitchen();
  t.stock.a = { ...stockRow('a', 'whole'), fill_percent: 30 };
  t.stock.b = { ...stockRow('b', 'uht', 2), fill_percent: 40 };
  applyLocal(t, action('stock.merge', 'a', { from_uid: 'b' }), {});
  assert.equal(t.stock.a.fill_percent, 70);
  assert.equal(t.stock.b.quantity, 1);
  assert.equal(t.stock.b.fill_percent, null);
  t.stock.b = { ...t.stock.b, fill_percent: 50 };
  applyLocal(t, action('stock.merge', 'a', { from_uid: 'b' }), {});
  assert.equal(t.stock.a.fill_percent, null);
  assert.equal(t.stock.b.fill_percent, 20);
});
