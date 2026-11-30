import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listText } from './listText.ts';
import type { ListEntry } from './types.ts';

const entry = (id: number, name: string, done = false, note = ''): ListEntry =>
  ({ id, name, done, note, list_id: 1, category: 'Other' }) as unknown as ListEntry;
const group = (title: string, entries: ListEntry[]) => ({ title, aisle_id: null, only_at: null, away: null, where: [], entries });

test('the open entries under their groups, in order, without bought ones or empty groups', () => {
  const text = listText({
    name: 'Groceries',
    groups: [
      group('Fruit and veg', [entry(1, 'Apples'), entry(2, 'Leeks', true)]),
      group('Bakery', [entry(3, 'Bread', true)]),
      group('Dairy', [entry(4, 'Butter', false, '250 g'), entry(5, 'Milk')]),
    ],
  }, (e) => [e.name, e.note].filter(Boolean).join(', '));
  assert.equal(text, 'Groceries\n\nFruit and veg\n- Apples\n\nDairy\n- Butter, 250 g\n- Milk');
});

test('an empty list is just its name', () => {
  assert.equal(listText({ name: 'Hardware', groups: [] }), 'Hardware');
});
