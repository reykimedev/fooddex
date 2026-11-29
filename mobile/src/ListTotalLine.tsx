import { formatPrice } from '@fooddex/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from './api';
import { s, Text } from './ui';

/** "About CHF 23.40 for 9 items · 3 without a price" under the list. Renders nothing until something has a price. */
export function ListTotalLine({ listId, storeId }: { listId: number; storeId?: number }) {
  const { t, i18n } = useTranslation();
  const data = useQuery({ queryKey: ['listTotal', listId, storeId ?? null], queryFn: () => api.listTotal(listId, storeId) }).data;
  if (!data || data.priced === 0) return null;
  const parts = [t('prices.listTotal', { total: formatPrice(data.total_cents, data.currency, i18n.language), count: data.priced })];
  if (data.missing) parts.push(t('prices.listMissing', { count: data.missing }));
  return <Text style={s.muted}>{parts.join(' · ')}</Text>;
}
