import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resources } from './i18n.ts';
import { notificationsFor, reminderText, type Reminder } from './reminders.ts';

/** A small stand-in for i18next: plurals by count (_one / _other) and {{name}} values. */
const tr = (lang: 'en' | 'de') => (key: string, o: Record<string, unknown> = {}) => {
  const texts = resources[lang].translation;
  const k = typeof o.count === 'number' ? `${key}_${o.count === 1 ? 'one' : 'other'}` : key;
  const text = texts[k] ?? texts[key];
  assert.ok(text, `missing text ${k}`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, v: string) => String(o[v]));
};
const en = tr('en');
const de = tr('de');

const r = (id: number, kind: Reminder['kind'], title: string, detail: Reminder['detail'] = {}): Reminder =>
  ({ id, kind, title, detail, created_at: '2026-11-30T06:00:00Z', notified: false });

test('one reminder reads like a sentence, in both languages', () => {
  assert.deepEqual(reminderText(r(1, 'out', 'Red Bull'), en, 'en'), { title: "You're out of Red Bull", body: 'None left at home.' });
  assert.equal(reminderText(r(1, 'out', 'Red Bull', { on_list: true }), en, 'en').body, 'Already on the list.');
  assert.equal(reminderText(r(2, 'low', 'Milch', { name_en: 'Milk', have: 1, min: 2 }), en, 'en').title, 'Milk is running low');
  assert.equal(reminderText(r(2, 'low', 'Milch', { name_en: 'Milk', have: 1, min: 2 }), de, 'de').title, 'Milch wird knapp');
  assert.equal(reminderText(r(3, 'expiring', 'Yoghurt', { days_left: 1, place: 'Fridge' }), en, 'en').body, 'Best before tomorrow · Fridge');
  assert.equal(reminderText(r(3, 'expiring', 'Yoghurt', { days_left: 3, place: 'Fridge' }), en, 'en').body, 'Best before in 3 days · Fridge');
  assert.equal(reminderText(r(4, 'check', 'Freezer', { every_days: 30 }), de, 'de').body, 'Alle 30 Tage');
});

test('many new reminders at once become one notification', () => {
  const few = notificationsFor({ reminders: [r(1, 'out', 'A'), r(2, 'out', 'B')], digest: null }, en, 'en');
  assert.deepEqual(few.map((n) => n.reminderId), [1, 2]);
  const many = notificationsFor({ reminders: [1, 2, 3, 4, 5].map((i) => r(i, 'out', `P${i}`)), digest: null }, en, 'en');
  assert.deepEqual(many, [{ title: '5 new reminders', body: 'P1, P2, P3, P4 …' }]);
  const digest = notificationsFor({ reminders: [], digest: { total: 2, counts: { out: 2 }, top: [r(1, 'out', 'A'), r(2, 'out', 'B')] } }, en, 'en');
  assert.deepEqual(digest, [{ title: '2 things need you today', body: 'A, B' }]);
});
