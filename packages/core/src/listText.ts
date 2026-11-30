import type { ListDetail, ListEntry } from './types.ts';

/**
 * The open list as plain text, to send to someone who isn't on Fooddex (WhatsApp, SMS): the list name, then
 * one line per entry under its group (aisle or category) in walking order. Bought entries and empty groups
 * are left out. `line` says how an entry reads ("Butter, 250 g"); by default just its name.
 */
export function listText(list: Pick<ListDetail, 'name' | 'groups'>, line: (e: ListEntry) => string = (e) => e.name): string {
  const out = [list.name];
  for (const g of list.groups) {
    const open = g.entries.filter((e) => !e.done);
    if (!open.length) continue;
    out.push('', g.title, ...open.map((e) => `- ${line(e)}`));
  }
  return out.join('\n');
}
