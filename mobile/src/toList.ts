import type { ListEntry } from '@fooddex/core';
import { api } from './api';

/** Put an item on its shopping list (or the first one), unless it, or its kind of item, is already there. */
export async function putOnList(productId: number): Promise<ListEntry> {
  const p = await api.product(productId);
  const listId = p.list_id ?? (await api.lists())[0]?.id;
  if (listId == null) throw new Error('no list');
  const open = (await api.list(listId)).groups
    .flatMap((g) => g.entries)
    .find((e) => !e.done && (e.product_id === p.id || (p.type_id !== null && e.type_id === p.type_id)));
  return open ?? api.addEntry(listId, { name: p.name, category: p.category, product_id: p.id });
}
