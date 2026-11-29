import { formatPrice } from '@fooddex/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { api } from './api';
import { Card, s, Text } from './ui';

/** What an item type costs across its products, always as an estimate. Renders nothing until a price is known. */
export function TypePriceRange({ typeId }: { typeId: number }) {
  const { t, i18n } = useTranslation();
  const data = useQuery({ queryKey: ['typePrices', typeId], queryFn: () => api.typePrices(typeId) }).data;
  if (!data || data.min_cents === null || data.max_cents === null) return null;
  const money = (cents: number) => formatPrice(cents, data.currency, i18n.language);
  const usual = data.products.find((p) => p.product_id === data.preferred_product_id);
  return (
    <Card style={{ gap: 2 }}>
      <Text style={s.muted}>{t('prices.title')}</Text>
      <Text style={{ fontSize: 18, fontWeight: '700' }}>
        {data.min_cents === data.max_cents ? t('prices.about', { price: money(data.min_cents) })
          : t('prices.range', { min: money(data.min_cents), max: money(data.max_cents) })}
      </Text>
      {usual && (
        <View>
          <Text style={s.muted}>{t('prices.usual', { name: usual.name, price: money(usual.amount_cents) })}</Text>
        </View>
      )}
    </Card>
  );
}
