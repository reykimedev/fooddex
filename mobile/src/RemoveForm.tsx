import type { StockItem } from '@fooddex/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from './api';
import { putOnList } from './toList';
import { Button, Check, s, Text } from './ui';

/** Chosen items to take out, and whether they go on the list: done once the undo bar is gone. */
export interface Removal { items: StockItem[]; toList: boolean }
export const UNDO_MS = 4000;

export async function commitRemoval(r: Removal) {
  for (const i of r.items) await api.deleteStock(i.id);
  if (r.toList) for (const id of new Set(r.items.map((i) => i.product_id))) await putOnList(id);
}

/** Take the chosen items out of this place (eaten, thrown away, or a row at 0 nobody needs). */
export function RemoveForm({ place, items, onDone }: { place: string; items: StockItem[]; onDone: (r: Removal | null) => void }) {
  const { t } = useTranslation();
  const [toList, setToList] = useState(false);
  return (
    <>
      <Text style={s.h2}>{t('place.removeTitle', { count: items.length, place })}</Text>
      <Text style={s.muted} numberOfLines={3}>{items.map((i) => i.product_name).join(', ')}</Text>
      <Text style={s.muted}>{t('place.removeHint')}</Text>
      <Check label={t('place.removeToList', { count: items.length })} value={toList} onChange={setToList} />
      <Button kind="danger" icon="trash" label={t('place.removeN', { count: items.length })} onPress={() => onDone({ items, toList })} />
      <Button kind="quiet" label={t('common.cancel')} onPress={() => onDone(null)} />
    </>
  );
}
