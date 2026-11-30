import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupItems, groupTag, groupTagNames, sectionMatchesTag, suggestSection } from './sections.ts';

const spaghetti = { catalog_tags: [{ key: 'pasta', en: 'Pasta', de: 'Teigwaren' }], tags: ['Italian'] };
const sections = [
  { id: 1, name: 'Fruit and veg', position: 0 },
  { id: 2, name: 'Teigwaren & Reis', position: 1 },
  { id: 3, name: 'Dry goods', position: 2 },
];

test('the main tag is the first catalog tag, else the first household tag', () => {
  assert.deepEqual(groupTagNames(spaghetti), ['Pasta', 'Teigwaren']);
  assert.equal(groupTag(spaghetti, 'de'), 'Teigwaren');
  assert.equal(groupTag(spaghetti, 'en'), 'Pasta');
  assert.equal(groupTag({ tags: ['', 'BBQ', 'Raclette'] }), 'BBQ');
  assert.equal(groupTag({ tags: [] }), null);
  assert.deepEqual(groupTagNames(null), []);
});

test('a section matches a tag by its words, ignoring case, accents and endings', () => {
  assert.ok(sectionMatchesTag('Teigwaren & Reis', ['Pasta', 'Teigwaren']));
  assert.ok(sectionMatchesTag('PASTA', ['Pasta']));
  assert.ok(sectionMatchesTag('Getränke', ['getranke']));
  assert.ok(sectionMatchesTag('Cheeses', ['Cheese']));
  assert.ok(!sectionMatchesTag('Dry goods', ['Pasta', 'Teigwaren']));
  assert.ok(!sectionMatchesTag('Tea', ['T']));
});

test('a section named after the tag is suggested first', () => {
  const s = suggestSection(groupTagNames(spaghetti), sections, [], () => [], 'Spaghetti');
  assert.equal(s?.section.id, 2);
  assert.equal(s?.why, 'name');
  assert.equal(s?.tag, 'Pasta');
});

test('else the section where most items with the same main tag sit', () => {
  const tags: Record<string, string[]> = { penne: ['Pasta', 'Teigwaren'], fusilli: ['Pasta'], rice: ['Rice'] };
  const placements = [
    { item: 'Penne', aisle_name: 'Dry goods' },
    { item: 'fusilli', aisle_name: 'dry goods' },
    { item: 'rice', aisle_name: 'Fruit and veg' },
    { item: 'spaghetti', aisle_name: 'Fruit and veg' },
  ];
  const plain = sections.filter((a) => a.id !== 2);
  const s = suggestSection(['Pasta'], plain, placements, (i) => tags[i.toLowerCase()] ?? [], 'Spaghetti');
  assert.equal(s?.section.id, 3);
  assert.equal(s?.why, 'neighbours');
  assert.equal(suggestSection(['Bread'], plain, placements, (i) => tags[i.toLowerCase()] ?? []), null);
  assert.equal(suggestSection([], sections, placements, () => ['Pasta']), null);
});

test('items group under their heading in walking order, the rest last', () => {
  const items = [
    { n: 'Apples', c: 'Fruit and veg' }, { n: 'Spaghetti', c: 'Pantry' }, { n: 'Pears', c: 'Fruit and veg' }, { n: 'Thing', c: null },
  ];
  const g = groupItems(items, (i) => i.c, 'Other');
  assert.deepEqual(g.map((x) => [x.title, x.items.map((i) => i.n)]), [
    ['Fruit and veg', ['Apples', 'Pears']], ['Pantry', ['Spaghetti']], ['Other', ['Thing']],
  ]);
  const ordered = groupItems(items, (i) => i.c, 'Other', new Map([['Pantry', 0], ['Fruit and veg', 1]]));
  assert.deepEqual(ordered.map((x) => x.title), ['Pantry', 'Fruit and veg', 'Other']);
});
