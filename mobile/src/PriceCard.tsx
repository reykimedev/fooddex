import { accents, dark, formatPrice, parsePrice, type PriceEstimate } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { api } from './api';
import { Button, Card, Check, Choice, Field, Glyph, s, SectionTitle, Sheet, Text } from './ui';

/** What a product usually costs, per store. Always an estimate; Open Prices fills in where the household has none. */
export function PriceCard({ productId }: { productId: number }) {
  const { t, i18n } = useTranslation();
  const prices = useQuery({ queryKey: ['prices', productId], queryFn: () => api.productPrices(productId) });
  const [adding, setAdding] = useState(false);
  const money = (cents: number, currency?: string) => formatPrice(cents, currency, i18n.language);
  const day = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' });
  const data = prices.data;

  return (
    <>
      <SectionTitle action={t('prices.add')} onAction={() => setAdding(true)}>{t('prices.title')}</SectionTitle>
      <Card style={{ paddingVertical: 4, gap: 0 }}>
        {!data?.estimates.length ? (
          <View style={{ paddingVertical: 12 }}>
            <Text style={s.text}>{t('prices.none')}</Text>
            <Text style={s.muted}>{t('prices.estimateHint')}</Text>
          </View>
        ) : (
          data.estimates.map((e: PriceEstimate, n) => (
            <View key={`${e.source}-${e.store_id}-${e.chain_id}-${e.label}`}
              style={[s.row, { paddingVertical: 11, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={s.text}>{e.label ?? t('prices.anyStore')}</Text>
                <Text style={s.muted}>
                  {e.source === 'open_prices' ? `${t('prices.fromOpenPrices')} · ${day(e.last_on)}`
                    : t(e.count === 1 ? 'prices.seen_one' : 'prices.seen', { count: e.count, date: day(e.last_on) })}
                </Text>
              </View>
              <Text style={{ fontWeight: '700', color: e.source === 'own' ? dark.text : dark.muted }}>
                {t('prices.about', { price: money(e.amount_cents, e.currency) })}
              </Text>
            </View>
          ))
        )}
      </Card>
      {!!data?.estimates.length && (
        <Text style={s.muted}>{[t('prices.estimateHint'), data.attribution ? t('prices.attribution') : ''].filter(Boolean).join(' ')}</Text>
      )}
      {!!data?.prices.length && <OwnPrices productId={productId} prices={data.prices} money={money} day={day} />}
      <AddPriceSheet productId={productId} open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

function OwnPrices({ productId, prices, money, day }: {
  productId: number; prices: { id: number; amount_cents: number; currency: string; seen_on: string; discounted: boolean }[];
  money: (cents: number, currency?: string) => string; day: (iso: string) => string;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: (id: number) => api.deletePrice(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['prices', productId] }),
  });
  const [open, setOpen] = useState(false);
  return (
    <Card style={{ paddingVertical: 4, gap: 0 }}>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }}
        style={[s.row, { minHeight: 48 }]}>
        <Text style={[s.text, { flex: 1 }]}>{`${t('prices.mine')} (${prices.length})`}</Text>
        <Glyph name={open ? 'up' : 'down'} size={18} color={dark.muted} />
      </Pressable>
      {open && prices.slice(0, 10).map((p) => (
        <View key={p.id} style={[s.row, { paddingVertical: 9, borderTopWidth: 1, borderColor: dark.line }]}>
          <Text style={[s.text, { flex: 1 }]}>{`${day(p.seen_on)}${p.discounted ? ` · ${t('prices.discounted')}` : ''}`}</Text>
          <Text style={s.text}>{money(p.amount_cents, p.currency)}</Text>
          <Pressable onPress={() => remove.mutate(p.id)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('prices.delete')}>
            <Glyph name="close" size={16} color={dark.muted} />
          </Pressable>
        </View>
      ))}
    </Card>
  );
}

type Where = string | null; // 's:<id>' a branch, 'c:<id>' a chain, null unknown

function AddPriceSheet({ productId, open, onClose }: { productId: number; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains, enabled: open });
  const [text, setText] = useState('');
  const [where, setWhere] = useState<Where>(null);
  const [discounted, setDiscounted] = useState(false);
  const [receipt, setReceipt] = useState(false);
  const cents = parsePrice(text);
  const save = useMutation({
    mutationFn: () => api.addPrice(productId, {
      amount_cents: cents!,
      store_id: where?.startsWith('s:') ? +where.slice(2) : null,
      chain_id: where?.startsWith('c:') ? +where.slice(2) : null,
      discounted,
      source: receipt ? 'receipt' : 'manual',
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['prices', productId] });
      setText(''); setDiscounted(false); setReceipt(false);
      onClose();
    },
  });
  // Each chain, then its branches, then stores without a chain.
  const options: [Where, string][] = [
    [null, t('prices.anyStore')],
    ...(chains.data?.chains ?? []).flatMap((c) => [
      [`c:${c.id}`, c.name] as [Where, string],
      ...c.stores.map((st) => [`s:${st.id}`, `${c.name} ${st.name}`] as [Where, string]),
    ]),
    ...(chains.data?.stores ?? []).map((st) => [`s:${st.id}`, st.name] as [Where, string]),
  ];

  return (
    <Sheet open={open} onClose={onClose}>
      <Text style={{ fontSize: 20, fontWeight: '700' }}>{t('prices.add')}</Text>
      <Field label={t('prices.amount')} value={text} onChange={setText} placeholder="1.95" keyboard="numeric" autoFocus
        hint={text && cents === null ? t('prices.invalid') : t('prices.estimateHint')} onSubmit={() => cents && save.mutate()} />
      <Choice label={t('prices.store')} value={where} onChange={setWhere} options={options} />
      <Check label={t('prices.discounted')} value={discounted} onChange={setDiscounted} />
      <Check label={t('prices.fromReceipt')} value={receipt} onChange={setReceipt} />
      {save.isError && <Text style={{ color: accents.rose }}>{t('common.error')}</Text>}
      <Button label={t('prices.add')} disabled={!cents || save.isPending} onPress={() => save.mutate()} />
    </Sheet>
  );
}
