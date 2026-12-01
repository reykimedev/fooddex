/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forgetRemembered, type Keep } from './remember.ts';
import { addScan, loadScans, saveScans, SCAN_HISTORY_MAX, scannedWhen, type ScanEntry } from './scanHistory.ts';

const memory = (): Keep & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => { data.set(k, v); },
    remove: async (k) => { data.delete(k); },
  };
};

test('newest first, a code scanned again moves to the top once', () => {
  let list: ScanEntry[] = [];
  list = addScan(list, { code: '7610000000001', name: 'Milk', at: 1 });
  list = addScan(list, { code: '7610000000002', at: 2 });
  list = addScan(list, { code: '7610000000001', name: 'Milk', at: 3 });
  assert.deepEqual(list.map((e) => [e.code, e.at]), [['7610000000001', 3], ['7610000000002', 2]]);
});

test('keeps only the last ones', () => {
  let list: ScanEntry[] = [];
  for (let i = 0; i < SCAN_HISTORY_MAX + 5; i++) list = addScan(list, { code: String(10_000_000 + i), at: i });
  assert.equal(list.length, SCAN_HISTORY_MAX);
  assert.equal(list[0].code, String(10_000_000 + SCAN_HISTORY_MAX + 4));
});

test('saved, loaded, and forgotten at sign-out', async () => {
  const keep = memory();
  await saveScans(keep, [{ code: 'fdx-abc', name: 'Freezer', label: true, at: 5 }]);
  assert.deepEqual(await loadScans(keep), [{ code: 'fdx-abc', name: 'Freezer', label: true, at: 5 }]);
  await forgetRemembered(keep);
  assert.deepEqual(await loadScans(keep), []);
});

test('a broken copy loads as empty', async () => {
  const keep = memory();
  keep.data.set('remembered.scans', '{not json');
  assert.deepEqual(await loadScans(keep), []);
  keep.data.set('remembered.scans', JSON.stringify([{ code: 1 }, { code: '123', at: 1 }]));
  assert.deepEqual(await loadScans(keep), [{ code: '123', at: 1 }]);
});

test('when it was scanned', () => {
  const now = new Date(2026, 11, 1, 14, 30).getTime();
  assert.deepEqual(scannedWhen(now - 20_000, now), { key: 'scanHistory.justNow' });
  assert.deepEqual(scannedWhen(now - 5 * 60_000, now), { key: 'scanHistory.minutesAgo', count: 5 });
  assert.deepEqual(scannedWhen(new Date(2026, 11, 1, 9, 5).getTime(), now), { key: 'scanHistory.today', time: '9:05' });
  assert.deepEqual(scannedWhen(new Date(2026, 10, 30, 22, 0).getTime(), now), { key: 'scanHistory.yesterday', time: '22:00' });
  assert.deepEqual(scannedWhen(new Date(2026, 10, 28, 18, 0).getTime(), now), { key: 'scanHistory.on', date: '28.11.', time: '18:00' });
});
