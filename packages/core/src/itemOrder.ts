/** The order of single items inside a store section, as arranged by hand on the list. */
import { itemKey } from './sync/sorting.ts';
import type { ItemType, ListEntry } from './types.ts';

/** The names an entry can stand under in a section's order: its own first, then its item's in both languages. */
export function entryNames(entry: Pick<ListEntry, 'name'>, type?: Pick<ItemType, 'name_de' | 'name_en'> | null): string[] {
  return [...new Set([entry.name, ...(type ? [type.name_de, type.name_en] : [])].map(itemKey).filter(Boolean))];
}

/**
 * A section's order after one item was put at `at` among the items showing (`names`, one list per item, the
 * moved one already in its new place). Items that are not on the list now keep their place in the order.
 */
export function orderAfterMove(order: readonly string[], names: readonly string[][], at: number): string[] {
  const moved = new Set(names[at]);
  const next = order.filter((k) => !moved.has(k));
  // Items without a place yet stand after those with one, as they show.
  names.forEach((n, i) => { if (i !== at && !n.some((k) => next.includes(k))) next.push(n[0]); });
  const place = (n: string[] | undefined) => (n ? next.findIndex((k) => n.includes(k)) : -1);
  const before = place(names[at - 1]);
  const after = place(names[at + 1]);
  next.splice(before >= 0 ? before + 1 : after >= 0 ? after : next.length, 0, names[at][0]);
  return next;
}
