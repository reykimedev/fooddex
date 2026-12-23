import { accents, dark, expiryColour, expiryKey, productLook, radii, rankSearch, starsLabel, type HistoryEntry } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { api } from './api';
import { useCategories } from './Categories';
import { Star } from './CheckPanel';
import { checkDue } from './HomeScreen';
import { ItemLook } from './ItemLook';
import { RecentSearches, useSearchHistory } from './SearchHistory';
import { useNav } from './nav';
import { SwipeRow, swipeColours } from './SwipeRow';
import { putOnList } from './toList';
import { Button, Card, Empty, Field, Glyph, Header, Icon, IconBox, Pill, s, SectionTitle, Text, type Glyph as G } from './ui';

/** Homie (mockup): what needs attention across the home, and the parts of the app. */
export function HomieScreen() {
  const { t } = useTranslation();
  const nav = useNav();
  const overview = useQuery({ queryKey: ['overview'], queryFn: api.overview });
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const o = overview.data;
  const due = places.data?.filter((p) => p.kind === 'place' && checkDue(p)) ?? [];
  const attention = (o?.use_soon.length ?? 0) + (o?.low_stock.length ?? 0) + due.length;
  // Swipes (#185): right puts it on the list, left uses one.
  const qc = useQueryClient();
  const toList = useMutation({ mutationFn: putOnList, onSuccess: () => qc.invalidateQueries() });
  const useOne = useMutation({ mutationFn: (sid: number) => api.useStock(sid, 1), onSuccess: () => qc.invalidateQueries() });

  const modules: { glyph: G; title: string; meta: string; go: () => void; colour: string }[] = [
    { glyph: 'home', title: t('homie.food'), meta: t('homie.foodMeta', { count: o?.item_count ?? 0 }), go: () => nav.tab('home'), colour: accents.mint },
    { glyph: 'list', title: t('homie.lists'), meta: t('homie.listsMeta', { count: o?.open_list_entries ?? 0 }), go: () => nav.tab('list'), colour: accents.butter },
    { glyph: 'store', title: t('homie.stores'), meta: t('homie.storesMeta'), go: () => nav.go({ name: 'stores' }), colour: accents.sky },
    { glyph: 'qr', title: t('homie.cards'), meta: t('homie.cardsMeta'), go: () => nav.go({ name: 'cards' }), colour: accents.butter },
    { glyph: 'qr', title: t('homie.labels'), meta: t('homie.labelsMeta'), go: () => nav.go({ name: 'scan', mode: 'label' }), colour: accents.lilac },
    { glyph: 'search', title: t('homie.catalog'), meta: t('homie.catalogMeta'), go: () => nav.go({ name: 'search' }), colour: accents.aqua },
    { glyph: 'alert', title: t('reminders.title'), meta: t('reminders.meta'), go: () => nav.go({ name: 'reminders' }), colour: accents.butter },
    { glyph: 'clipboard', title: t('homie.checks'), meta: due.length ? t('homie.checksDue', { count: due.length }) : t('home.allFine'), go: () => due[0] && nav.go({ name: 'check', placeId: due[0].id }), colour: accents.rose },
  ];

  return (
    <View style={s.screen}>
      <Header>
        <Text style={s.muted}>Homie</Text>
        <Text style={s.title}>{t('homie.title')}</Text>
      </Header>
      <ScrollView contentContainerStyle={s.content}>
        <SectionTitle>{t('homie.attention')}</SectionTitle>
        {o && attention === 0 && <Empty>{t('homie.nothing')}</Empty>}
        {o && attention > 0 && (
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            {o.use_soon.map((i, n) => {
              const c = accents[expiryColour(i.days_left)];
              const k = expiryKey(i.days_left);
              return (
                <SwipeRow key={`u${i.id}`}
                  right={{ label: t('home.toList'), glyph: 'list', colour: swipeColours.add, run: () => toList.mutate(i.product_id) }}
                  left={i.quantity > 0 ? { label: t('home.swipeUse'), glyph: 'minus', colour: swipeColours.use, run: () => useOne.mutate(i.id) } : undefined}>
                <Pressable onPress={() => nav.go({ name: 'item', id: i.product_id })} style={[s.row, { minHeight: 56, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
                  <Icon name={i.icon} color={c} />
                  <View style={{ flex: 1 }}><Text style={s.text}>{i.product_name}</Text><Text style={s.muted}>{i.place_name}</Text></View>
                  {k && <Pill colour={c}>{t(k.key, { count: k.count })}</Pill>}
                </Pressable>
                </SwipeRow>
              );
            })}
            {o.low_stock.map((p) => (
              <SwipeRow key={`l${p.id}`} right={{ label: t('home.toList'), glyph: 'list', colour: swipeColours.add, run: () => toList.mutate(p.id) }}>
              <Pressable onPress={() => nav.go({ name: 'item', id: p.id })} style={[s.row, { minHeight: 56, borderTopWidth: 1, borderColor: dark.line }]}>
                <Icon name={p.icon} color={accents.butter} />
                <View style={{ flex: 1 }}><Text style={s.text}>{p.name}</Text><Text style={s.muted}>{t('homie.lowMeta', { have: p.in_stock, min: p.min_stock })}</Text></View>
                <Pill colour={accents.butter}>{t('homie.low')}</Pill>
              </Pressable>
              </SwipeRow>
            ))}
            {due.map((p) => (
              <Pressable key={`c${p.id}`} onPress={() => nav.go({ name: 'check', placeId: p.id })} style={[s.row, { minHeight: 56, borderTopWidth: 1, borderColor: dark.line }]}>
                <Icon name={p.icon} color={accents[p.colour]} />
                <View style={{ flex: 1 }}><Text style={s.text}>{t('home.stockCheck', { place: p.name })}</Text><Text style={s.muted}>{t('homie.checkMeta')}</Text></View>
                <Glyph name="next" size={18} color={dark.muted} />
              </Pressable>
            ))}
          </Card>
        )}

        <SectionTitle>{t('homie.modules')}</SectionTitle>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {modules.map((m) => (
            <Pressable key={m.title} onPress={m.go} accessibilityRole="button"
              style={({ pressed }) => ({ width: '48.8%', minHeight: 104, backgroundColor: dark.surface, borderRadius: radii.card, borderWidth: 1, borderColor: dark.line, padding: 12, gap: 6, opacity: pressed ? 0.75 : 1 })}>
              <View style={{ width: 36, height: 36, borderRadius: radii.button, backgroundColor: m.colour, alignItems: 'center', justifyContent: 'center' }}>
                <Glyph name={m.glyph} size={18} color={dark.ink} />
              </View>
              <Text style={{ fontSize: 15, fontWeight: '700' }}>{m.title}</Text>
              <Text style={s.muted} numberOfLines={2}>{m.meta}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={s.muted}>{t('homie.modulesHint')}</Text>
      </ScrollView>
    </View>
  );
}

/** Search the catalog: everything known, with how many are at home. */
/** Under a search match: the household's average rating and never buy, from the history. */
function HistoryLine({ entry }: { entry?: HistoryEntry }) {
  const { t } = useTranslation();
  if (!entry || (!entry.never_buy && entry.average_stars == null)) return null;
  return (
    <View style={[s.row, { gap: 6 }]}>
      {entry.average_stars != null && <Star on size={13} />}
      {entry.average_stars != null && <Text style={{ fontSize: 13, color: accents.butter }}>{starsLabel(entry.average_stars)}</Text>}
      {entry.never_buy && <Text style={{ fontSize: 13, color: accents.rose, fontWeight: '600' }}>{t('history.neverBuy')}</Text>}
    </View>
  );
}

export function SearchScreen() {
  const { t } = useTranslation();
  const cats = useCategories();
  const nav = useNav();
  const [q, setQ] = useState('');
  const recent = useSearchHistory('search', q);
  // Every product, searched here on the device: best match first, a name in either language counting (#254).
  const all = useQuery({ queryKey: ['products', ''], queryFn: () => api.products('') });
  const products = { data: useMemo(() => all.data && rankSearch(all.data, q, productLook), [all.data, q]) };
  // What the history says about each match: the household's average rating and never buy.
  const hist = useQuery({ queryKey: ['history', 'search', q], queryFn: () => api.history(q) });
  const histOf = new Map((hist.data ?? []).map((h) => [h.product.id, h]));
  // Where each product is: every batch at home, by place (Freezer › Drawer 2).
  const stock = useQuery({ queryKey: ['stock', 'all'], queryFn: () => api.stock() });
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const byId = new Map((places.data ?? []).map((x) => [x.id, x]));
  const pathOf = (pid: number) => { const x = byId.get(pid); const up = x?.parent_id ? byId.get(x.parent_id) : null; return [up?.name, x?.name].filter(Boolean).join(' › '); };
  const where = new Map<number, string[]>();
  for (const b of stock.data ?? []) where.set(b.product_id, [...new Set([...(where.get(b.product_id) ?? []), pathOf(b.place_id)])]);
  const needle = q.trim().toLowerCase();
  const placeHits = needle ? rankSearch(places.data ?? [], q, (x) => ({ names: [x.name], name: x.name })) : [];
  return (
    <View style={s.screen}>
      <Header>
        <View style={[s.row, { gap: 8 }]}>
          <Pressable onPress={nav.back} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('common.back')} style={{ width: 32, height: 48, justifyContent: 'center' }}>
            <Glyph name="back" />
          </Pressable>
          <Field value={q} onChange={setQ} placeholder={t('search.placeholder')} autoFocus onSubmit={() => recent.record(q)} />
        </View>
      </Header>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        {!needle && <RecentSearches history={recent} onPick={setQ} />}
        {placeHits.map((x) => (
          <Pressable key={`pl${x.id}`} onPress={() => nav.go({ name: 'place', id: x.id })} style={({ pressed }) => [s.row, { minHeight: 60, borderBottomWidth: 1, borderColor: dark.line, opacity: pressed ? 0.7 : 1 }]}>
            <IconBox icon={x.icon} colour={accents[x.colour]} />
            <View style={{ flex: 1 }}>
              <Text style={s.text}>{x.name}</Text>
              <Text style={s.muted}>{[x.parent_id ? byId.get(x.parent_id)?.name : null, t(x.kind === 'box' ? 'place.box' : 'place.place')].filter(Boolean).join(' · ')}</Text>
            </View>
            <Glyph name="next" size={18} color={dark.muted} />
          </Pressable>
        ))}
        {products.data?.map((p) => (
          <Pressable key={p.id} onPress={() => nav.go({ name: 'item', id: p.id })} style={({ pressed }) => [s.row, { minHeight: 60, borderBottomWidth: 1, borderColor: dark.line, opacity: pressed ? 0.7 : 1 }]}>
            <ItemLook item={p} />
            <View style={{ flex: 1 }}>
              <Text style={s.text}>{p.name}</Text>
              <Text style={s.muted}>{[p.brand, cats.name(p.category)].filter(Boolean).join(' · ')}</Text>
              <HistoryLine entry={histOf.get(p.id)} />
              {!!where.get(p.id)?.length && (
                <View style={[s.row, { gap: 4 }]}>
                  <Glyph name="pin" size={13} color={accents.mint} />
                  <Text style={{ fontSize: 13, color: accents.mint, flex: 1 }} numberOfLines={1}>{where.get(p.id)!.join(', ')}</Text>
                </View>
              )}
            </View>
            <Text style={{ color: p.in_stock > 0 ? dark.text : dark.faint, fontWeight: '700' }}>{p.in_stock}</Text>
          </Pressable>
        ))}
        {products.data?.length === 0 && <Empty>{q ? t('search.none', { q }) : t('search.empty')}</Empty>}
        <Button kind="outline" icon="scan" label={t('search.scanNew')} onPress={() => nav.go({ name: 'scan', mode: 'add' })} />
      </ScrollView>
    </View>
  );
}
