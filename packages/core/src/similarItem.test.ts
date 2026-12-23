import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { similarItem } from './similarItem.ts';

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
// The same cases run on the server (backend/tests/test_similar_item.py).
const { own, cases } = read('./similarItem.cases.json') as { own: { name: string; category: string }[]; cases: [string, string | null][] };
const catalog = read('../../../backend/fooddex/catalog.json') as {
  key: string; en: string; de: string; category: string; aliases_en?: string[]; aliases_de?: string[];
}[];
const items = [
  ...catalog.map((i) => ({ key: i.key, name_de: i.de, name_en: i.en, category: i.category, aliases: [...(i.aliases_en ?? []), ...(i.aliases_de ?? [])] })),
  ...own.map((o) => ({ key: null, name_de: o.name, name_en: o.name, category: o.category })),
];

test('a new item goes where the item it is most like is', () => {
  for (const [name, category] of cases) assert.equal(similarItem(items, name)?.category ?? null, category, name);
});

test('hidden items and items in Other say nothing', () => {
  const milk = { name_de: 'Milch', name_en: 'Milk', category: 'Dairy' };
  assert.equal(similarItem([milk], 'Ziegenmilch'), milk);
  assert.equal(similarItem([{ ...milk, hidden: true }], 'Ziegenmilch'), null);
  assert.equal(similarItem([{ ...milk, category: 'Other' }], 'Ziegenmilch'), null);
});
