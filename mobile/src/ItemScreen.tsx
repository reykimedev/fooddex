import { accents, brand, categoryColour, dark, expiryColour, expiryKey, radii, type ListEntry } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, ScrollView, View } from 'react-native';
import { api } from './api';
import { useNav } from './nav';
import { BackHeader, Card, Check, Chip, Empty, Glyph, Icon, s, SectionTitle, Stepper, Text } from './ui';

/** One product: how many at home, the batches and where they are, and the restock rules. */
export function ItemScreen({ id }: { id: number }) {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const product = useQuery({ queryKey: ['product', id], queryFn: () => api.product(id) });
  const stock = useQuery({ queryKey: ['stock', { product: id }], queryFn: () => api.stock({ product_id: id }) });
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const [added, setAdded] = useState<ListEntry | null>(null);
  const refresh = () => qc.invalidateQueries();

  const batches = stock.data ?? [];
  const total = batches.reduce((n, b) => n + b.quantity, 0);
  const first = batches[0];
  const use = useMutation({
    mutationFn: () => api.useStock(first!.id, 1),
    onSuccess: (r) => { setAdded(r.added_to_list); refresh(); },
  });
  const add = useMutation({
    mutationFn: () => {
      const target = first ?? null;
      const placeId = target?.place_id ?? places.data?.find((p) => p.kind === 'place')?.id;
      return api.addStock({ product_id: id, place_id: placeId!, quantity: 1, unit: target?.unit ?? 'pcs' });
    },
    onSuccess: () => { setAdded(null); refresh(); },
  });
  const undo = useMutation({
    mutationFn: async () => {
      if (added) await api.deleteEntry(added.id);
      const placeId = places.data?.find((p) => p.kind === 'place')?.id;
      await api.addStock({ product_id: id, place_id: placeId!, quantity: 1 });
    },
    onSuccess: () => { setAdded(null); refresh(); },
  });
  const update = useMutation({
    mutationFn: (patch: { min_stock?: number; auto_list?: boolean }) => api.updateProduct(id, patch),
    onSuccess: refresh,
  });

  const p = product.data;
  if (!p) return <View style={s.screen}><BackHeader title="…" />{product.isError && <View style={s.content}><Empty>{t('common.error')}</Empty></View>}</View>;
  const c = accents[categoryColour(p.category)];
  const soonest = batches.find((b) => b.days_left !== null);
  const k = soonest ? expiryKey(soonest.days_left) : null;
  const where = [...new Set(batches.map((b) => b.place_name))].join(' · ');

  return (
    <View style={s.screen}>
      <BackHeader title="" kicker={where || t('item.notAtHome')}>
        <View style={[s.row, { alignItems: 'flex-start', gap: 14 }]}>
          <View style={{ width: 88, height: 88, borderRadius: radii.card, backgroundColor: brand.green, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
            {p.image_url ? <Image source={{ uri: p.image_url }} style={{ width: 88, height: 88 }} accessibilityLabel={p.name} />
              : <Icon name={p.icon} size={44} color={accents.mint} />}
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ fontSize: 22, fontWeight: '700', letterSpacing: -0.5 }}>{p.name}</Text>
            <Text style={s.muted}>{[p.brand, p.category].filter(Boolean).join(' · ')}</Text>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
              {k && soonest && <Chip tone="mint">{`${soonest.quantity} · ${t(k.key, { count: k.count })}`}</Chip>}
              {p.min_stock > 0 && <Chip>{t('item.min', { n: p.min_stock })}</Chip>}
            </View>
          </View>
        </View>
      </BackHeader>
      <ScrollView contentContainerStyle={s.content}>
        <Card style={[s.row, { justifyContent: 'space-between' }]}>
          <View>
            <Text style={s.muted}>{t('item.atHome')}</Text>
            <Text style={{ fontSize: 34, fontWeight: '700' }}>{Number.isInteger(total) ? total : total.toFixed(1)}</Text>
          </View>
          <Stepper value={total} onMinus={() => first && use.mutate()} onPlus={() => add.mutate()} big hideValue />
        </Card>

        {added && (
          <View style={{ backgroundColor: '#17381F', borderRadius: radii.card, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Glyph name="check" size={18} color={accents.mint} />
            <Text style={{ flex: 1, fontSize: 14 }}>
              <Text style={{ fontWeight: '700', color: accents.mint }}>{t(added.reason === 'restock' ? 'item.belowMin' : 'item.lastUsed')}</Text> {t('item.addedToList')}
            </Text>
            <Pressable onPress={() => undo.mutate()} hitSlop={8}><Text style={{ color: accents.mint, fontWeight: '700' }}>{t('common.undo')}</Text></Pressable>
          </View>
        )}

        <SectionTitle>{t('item.batches')}</SectionTitle>
        {batches.length === 0 ? <Empty>{t('item.noBatches')}</Empty> : (
          <Card style={{ paddingVertical: 4, gap: 0 }}>
            {batches.map((b, n) => {
              const bk = expiryKey(b.days_left);
              const bc = accents[expiryColour(b.days_left)];
              return (
                <Pressable key={b.id} onPress={() => nav.go({ name: 'place', id: b.place_id })}
                  style={[s.row, { paddingVertical: 11, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: b.days_left !== null ? bc : dark.faint }} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.text}>{`${b.quantity}${b.unit !== 'pcs' ? ` ${b.unit}` : ''}`}</Text>
                    <Text style={s.muted}>{bk ? t(bk.key, { count: bk.count }) : t('place.noDate')}{b.opened_on ? ` · ${t('place.opened')}` : ''}</Text>
                  </View>
                  <Text style={{ color: dark.muted, fontSize: 13 }}>{b.place_name}</Text>
                </Pressable>
              );
            })}
          </Card>
        )}

        <Card style={{ paddingVertical: 4, gap: 0 }}>
          <Check label={t('item.autoList')} value={p.auto_list} onChange={(v) => update.mutate({ auto_list: v })} />
          <View style={s.divider} />
          <View style={[s.row, { minHeight: 56, justifyContent: 'space-between' }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '500' }}>{t('item.minStock')}</Text>
              <Text style={s.muted}>{t('item.minHint')}</Text>
            </View>
            <Stepper value={p.min_stock} onMinus={() => update.mutate({ min_stock: Math.max(0, p.min_stock - 1) })} onPlus={() => update.mutate({ min_stock: p.min_stock + 1 })} />
          </View>
          {p.barcode && (
            <>
              <View style={s.divider} />
              <View style={[s.row, { minHeight: 48, justifyContent: 'space-between' }]}>
                <Text style={{ fontSize: 15, fontWeight: '500' }}>{t('item.barcode')}</Text>
                <Text style={{ color: dark.muted }}>{p.barcode}</Text>
              </View>
            </>
          )}
        </Card>
        <Text style={[s.muted, { color: c }]}>{p.source === 'off' ? t('item.fromOff') : ''}</Text>
      </ScrollView>
    </View>
  );
}
