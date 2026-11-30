import { accents, dark, radii, soldAt, type Chain, type Product } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { api } from './api';
import { useNav } from './nav';
import { Field, Glyph, s, Text } from './ui';

function StoreChip({ label, on, linked, onPress, hint }: { label: string; on?: boolean; linked?: boolean; onPress?: () => void; hint?: string }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : 'text'} accessibilityHint={hint}
      accessibilityState={on === undefined ? undefined : { selected: on }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: 10, borderRadius: radii.chip,
        backgroundColor: on ? dark.text : dark.ground, borderWidth: 1, borderColor: on ? dark.text : linked ? accents.mint : dark.lineStrong }}>
      {on && <Glyph name="check" size={14} color={dark.ink} />}
      <Text style={{ color: on ? dark.ink : linked ? accents.mint : dark.muted, fontWeight: '600', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

/**
 * Where to buy a product (#100): the chains it is sold only at (its own store rules), and the stores Open Food Facts
 * users saw it at, linked to the household's chains by name (a tap opens the chain). Adding offers those chains first.
 */
export function SoldAt({ product: p }: { product: Product }) {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const rulesKey = ['rules', 'product', p.id];
  const rules = useQuery({ queryKey: rulesKey, queryFn: () => api.rules({ product_id: p.id }) });
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const done = () => { qc.invalidateQueries({ queryKey: rulesKey }); qc.invalidateQueries({ queryKey: ['list'] }); };
  const add = useMutation({ mutationFn: (chainId: number) => api.addRule({ chain_id: chainId, kind: 'only', product_id: p.id }), onSuccess: done });
  const remove = useMutation({ mutationFn: (ruleId: number) => api.deleteRule(ruleId), onSuccess: done });

  const all: Chain[] = chains.data?.chains ?? [];
  const only = (rules.data ?? []).filter((r) => r.kind === 'only' && r.product_id === p.id && r.chain_id != null && r.store_id == null);
  const ruleOf = new Map(only.map((r) => [r.chain_id!, r.id]));
  const seen = soldAt(p.details.stores, all);
  const toggle = (c: Chain) => (ruleOf.has(c.id) ? remove.mutate(ruleOf.get(c.id)!) : add.mutate(c.id));
  const busy = add.isPending || remove.isPending;
  const seenIds = new Set(seen.flatMap((x) => (x.chain ? [x.chain.id] : [])));
  // In the add list, the chains Open Food Facts users saw it at come first.
  const others = all
    .filter((c) => !ruleOf.has(c.id) && c.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(seenIds.has(b.id)) - Number(seenIds.has(a.id)));
  if (!seen.length && !only.length && !all.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 12, color: dark.muted }}>{t('details.whereToBuy')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {only.length === 0 && <Text style={s.muted}>{t('details.anywhere')}</Text>}
        {all.filter((c) => ruleOf.has(c.id)).map((c) => (
          <StoreChip key={c.id} label={c.name} on onPress={busy ? undefined : () => toggle(c)} hint={t('details.removeStore')} />
        ))}
        <Pressable onPress={() => setAdding((v) => !v)} accessibilityRole="button" hitSlop={6}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 32, paddingHorizontal: 6 }}>
          <Glyph name={adding ? 'up' : 'plus'} size={14} color={accents.mint} />
          <Text style={{ color: accents.mint, fontWeight: '700', fontSize: 13 }}>{t('details.addStore')}</Text>
        </Pressable>
      </View>
      {adding && (
        <View style={{ gap: 6 }}>
          {all.length > 8 && <Field value={q} onChange={setQ} placeholder={t('details.findStore')} />}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {others.map((c) => <StoreChip key={c.id} label={c.name} on={false} linked={seenIds.has(c.id)} onPress={busy ? undefined : () => toggle(c)} />)}
          </View>
        </View>
      )}
      {seen.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text style={[s.muted, { fontSize: 12 }]}>{t('details.seenAt')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {seen.map((x) => (x.chain ? (
              <StoreChip key={x.name} label={x.chain.name} linked onPress={() => nav.go({ name: 'chain', id: x.chain!.id })} hint={t('details.openChain')} />
            ) : <StoreChip key={x.name} label={x.name} />))}
          </View>
        </View>
      )}
    </View>
  );
}
