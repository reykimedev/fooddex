import { accents, brand, dark, expiryColour, expiryKey, itemsWithin, radii, type ListEntry, type Place, type StockItem } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { api } from './api';
import { useManualRefresh } from './refresh';
import { useNav } from './nav';
import { OpenTwice } from './StockSheet';
import { SwipeRow, swipeColours } from './SwipeRow';
import { putOnList } from './toList';
import { HomeFavourites } from './Favourites';
import { Button, Empty, Glyph, Header, Icon, IconButton, Pill, s, SectionTitle, Sheet, Text, useWide } from './ui';

/** Days since a stock check, or null when the place has no check rhythm. */
export function checkDue(p: Place): boolean {
  if (!p.check_every_days) return false;
  if (!p.last_checked_at) return true;
  const days = (Date.now() - new Date(p.last_checked_at).getTime()) / 86_400_000;
  return days >= p.check_every_days;
}

export function HomeScreen() {
  const { t } = useTranslation();
  const nav = useNav();
  const overview = useQuery({ queryKey: ['overview'], queryFn: api.overview });
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const o = overview.data;
  const top = places.data?.filter((p) => p.kind === 'place') ?? [];
  const boxes = (id: number) => places.data?.filter((p) => p.parent_id === id).length ?? 0;
  const due = top.find(checkDue);
  // Pull down and Retry give up waiting after a few seconds when the server is down.
  const { refreshing, refresh } = useManualRefresh(() => Promise.all([overview.refetch(), places.refetch()]));
  const wide = useWide(); // the side menu already shows the name
  // Three place cards a row on the phone, six on a wide window (#94).
  const placeWidth = wide ? '15.6%' : '31.6%';
  const qc = useQueryClient();
  // Used one, right from a Use soon row (#80), with a short undo bar like the item page.
  const [used, setUsed] = useState<{ item: StockItem; listed: ListEntry | null } | null>(null);
  const use = useMutation({
    mutationFn: (i: StockItem) => api.useStock(i.id, 1),
    onSuccess: (r, i) => { setUsed({ item: i, listed: r.added_to_list }); void qc.invalidateQueries(); },
  });
  const undo = useMutation({
    mutationFn: async (u: { item: StockItem; listed: ListEntry | null }) => {
      if (u.listed) await api.deleteEntry(u.listed.id);
      await api.addStock({ product_id: u.item.product_id, place_id: u.item.place_id, quantity: 1, unit: u.item.unit, expires_on: u.item.expires_on });
    },
    onSuccess: () => { setUsed(null); void qc.invalidateQueries(); },
  });
  // Long-press a place card (right-click in a browser) for a quick menu, without opening the place first.
  const [menu, setMenu] = useState<Place | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // A browser sends a click where the finger lets go, which would land on the menu that just opened under it.
  const letGoAt = useRef(0);
  // Swipe a Use soon row (#185): right puts it on the list, left uses one.
  const toList = useMutation({ mutationFn: putOnList, onSuccess: () => qc.invalidateQueries() });
  useEffect(() => {
    if (!used) return;
    const timer = setTimeout(() => setUsed(null), 4000);
    return () => clearTimeout(timer);
  }, [used]);

  return (
    <View style={s.screen}>
      <Header>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          {wide ? <Text style={s.title}>{t('nav.home')}</Text>
            : <Text style={{ fontSize: 22, fontWeight: '700', letterSpacing: -0.6 }}>fooddex<Text style={{ color: accents.mint, fontWeight: '700' }}>.</Text></Text>}
          <IconButton glyph="search" label={t('search.title')} onPress={() => nav.go({ name: 'search' })} />
        </View>
      </Header>
      <ScrollView contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={accents.mint} />}>
        {(overview.isError || places.isError) && (
          <View style={{ gap: 10 }}>
            <Empty>{t('common.error')}</Empty>
            <Button small kind="quiet" label={t('home.retry')} disabled={refreshing} onPress={refresh} style={{ alignSelf: 'center' }} />
          </View>
        )}
        {o && (
          <>
            <View style={{ backgroundColor: brand.green, borderRadius: radii.hero, padding: 16, gap: 2, overflow: 'hidden' }}>
              <View style={{ position: 'absolute', right: -40, bottom: -60, width: 150, height: 150, borderRadius: 75, borderWidth: 18, borderColor: brand.greenPressed }} />
              <View style={{ position: 'absolute', right: 16, top: 16, width: 40, height: 40, borderRadius: radii.button, backgroundColor: accents.mint, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="leaf" size={22} color={brand.greenDeep} stroke={2} />
              </View>
              <Text style={{ color: accents.mint, fontWeight: '600', fontSize: 13 }}>{t('home.thisWeek')}</Text>
              <Text style={{ fontSize: 48, fontWeight: '700', letterSpacing: -2, lineHeight: 54 }}>
                {o.use_soon.length}<Text style={{ fontSize: 20, fontWeight: '700', letterSpacing: -0.4 }}>  {t('home.toUseUp')}</Text>
              </Text>
              <Text style={{ color: brand.greenLight, fontSize: 13 }}>{t('home.summary', { low: o.low_stock.length, list: o.open_list_entries })}</Text>
            </View>

            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Stat n={o.item_count} label={t('home.items')} bg={accents.lilac} onPress={() => nav.go({ name: 'search' })} />
              <Stat n={o.open_list_entries} label={t('home.onList')} bg={accents.butter} onPress={() => nav.tab('list')} />
              <Stat n={o.low_stock.length} label={t('home.low')} bg={accents.aqua} onPress={() => nav.tab('homie')} />
            </View>

            {o.use_soon.length > 0 && <SectionTitle action={t('home.seeAll')} onAction={() => nav.tab('homie')}>{t('home.useSoon')}</SectionTitle>}
            <View>
              {o.use_soon.slice(0, 5).map((i) => {
                const c = accents[expiryColour(i.days_left)];
                const k = expiryKey(i.days_left);
                return (
                  <SwipeRow key={i.id}
                    right={{ label: t('home.toList'), glyph: 'list', colour: swipeColours.add, run: () => toList.mutate(i.product_id) }}
                    left={i.quantity > 0 ? { label: t('home.swipeUse'), glyph: 'minus', colour: swipeColours.use, run: () => !use.isPending && use.mutate(i) } : undefined}>
                  <Pressable onPress={() => nav.go({ name: 'item', id: i.product_id })}
                    style={({ pressed }) => [s.row, { borderTopWidth: 1, borderColor: dark.line, paddingVertical: 10, opacity: pressed ? 0.7 : 1 }]}>
                    <View style={{ width: 42, height: 42, borderRadius: radii.button, borderWidth: 1.5, borderColor: c, alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name={i.icon} color={c} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.text}>{i.product_name}</Text>
                      <Text style={s.muted}>{i.place_name}</Text>
                    </View>
                    {k && <Pill colour={c}>{t(k.key, { count: k.count })}</Pill>}
                    {i.quantity > 0 && (
                      <IconButton glyph="minus" size={36} label={t('home.usedOne', { name: i.product_name })} onPress={() => !use.isPending && use.mutate(i)} />
                    )}
                  </Pressable>
                  </SwipeRow>
                );
              })}
            </View>
            <HomeFavourites items={o.favourites} />
            <OpenTwice groups={o.open_twice} />
            {o.used_up.length > 0 && <UsedUp items={o.used_up} />}
            {o.item_count === 0 && <Empty>{t('home.empty')}</Empty>}
          </>
        )}

        {places.data && (
          <SectionTitle action={due ? t('home.stockCheck', { place: due.name }) : undefined} onAction={() => due && nav.go({ name: 'check', placeId: due.id })}>
            {t('home.placesTitle')}
          </SectionTitle>
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {top.map((p) => {
            const c = accents[p.colour];
            const n = boxes(p.id);
            const sub = p.use_soon_count > 0 ? t('home.expiring', { count: p.use_soon_count })
              : checkDue(p) ? t('home.checkDue') : n > 0 ? t('home.boxes', { count: n }) : t('home.allFine');
            const subColour = p.use_soon_count > 0 ? accents.rose : checkDue(p) ? accents.butter : dark.muted;
            return (
              <Pressable key={p.id} onPress={() => nav.go({ name: 'place', id: p.id })} accessibilityRole="button"
                onLongPress={() => setMenu(p)} delayLongPress={350} onPressOut={() => { letGoAt.current = Date.now(); }} accessibilityHint={t('home.placeMenuHint')}
                accessibilityActions={[{ name: 'longpress' }]} onAccessibilityAction={() => setMenu(p)}
                {...(Platform.OS === 'web' ? { onContextMenu: (ev: { preventDefault: () => void }) => { ev.preventDefault(); setMenu(p); } } : {})}
                style={({ pressed }) => ({ width: placeWidth, backgroundColor: dark.surface, borderRadius: radii.card, borderWidth: 1, borderColor: dark.line, borderTopWidth: 3, borderTopColor: c, padding: 10, gap: 4, opacity: pressed ? 0.75 : 1 })}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <Icon name={p.icon} size={20} color={c} />
                  <Text style={{ fontSize: 18, fontWeight: '700' }}>{itemsWithin(p, places.data ?? [])}</Text>
                </View>
                <Text style={{ fontSize: 14, fontWeight: '600' }} numberOfLines={1}>{p.name}</Text>
                <Text style={{ fontSize: 11, color: subColour }} numberOfLines={1}>{sub}</Text>
              </Pressable>
            );
          })}
          <Pressable onPress={() => nav.go({ name: 'place', id: 0 })} accessibilityRole="button" accessibilityLabel={t('place.new')}
            style={{ width: placeWidth, minHeight: 86, borderRadius: radii.card, borderWidth: 1.5, borderStyle: 'dashed', borderColor: dark.lineStrong, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
            <Glyph name="plus" size={20} color={dark.muted} />
            <Text style={{ fontSize: 12, color: dark.muted }}>{t('place.new')}</Text>
          </Pressable>
        </View>
      </ScrollView>
      <Sheet open={menu !== null} onClose={closeMenu}>
        {menu && <PlaceMenu place={menu} onDone={closeMenu} letGoAt={letGoAt} />}
      </Sheet>
      {used && (
        <View accessibilityLiveRegion="polite" style={{ position: 'absolute', left: 16, right: 16, bottom: 16, flexDirection: 'row', alignItems: 'center', gap: 10,
          paddingVertical: 10, paddingHorizontal: 14, borderRadius: radii.card, backgroundColor: dark.text }}>
          <Glyph name="minus" size={18} color={dark.ink} />
          <Text style={{ flex: 1, color: dark.ink, fontWeight: '600' }} numberOfLines={1}>
            {t(used.listed ? 'home.usedOneListed' : 'home.usedOne', { name: used.item.product_name })}
          </Text>
          <Pressable onPress={() => undo.mutate(used)} disabled={undo.isPending} hitSlop={8} accessibilityRole="button">
            <Text style={{ color: brand.green, fontWeight: '700' }}>{t('common.undo')}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** The quick menu of a place card: what you would otherwise open the place for. */
function PlaceMenu({ place, onDone, letGoAt }: { place: Place; onDone: () => void; letGoAt: RefObject<number> }) {
  const { t } = useTranslation();
  const nav = useNav();
  const go = (r: Parameters<typeof nav.go>[0]) => {
    if (Date.now() - letGoAt.current < 400) return; // the click of letting go, not a tap
    onDone();
    nav.go(r);
  };
  return (
    <>
      <View style={[s.row, { gap: 10 }]}>
        <Icon name={place.icon} color={accents[place.colour]} />
        <Text style={[s.h2, { flex: 1 }]} numberOfLines={1}>{place.name}</Text>
      </View>
      <Button icon="scan" label={t('home.placeScanIn')} onPress={() => go({ name: 'scan', mode: 'add', placeId: place.id })} />
      <Button kind="outline" icon="minus" label={t('home.placeScanUse')} onPress={() => go({ name: 'scan', mode: 'use', placeId: place.id })} />
      <Button kind="outline" icon="clipboard" label={t('home.placeCheck')} onPress={() => go({ name: 'check', placeId: place.id })} />
      <Button kind="outline" icon="next" label={t('home.placeOpen', { place: place.name })} onPress={() => go({ name: 'place', id: place.id })} />
    </>
  );
}

function Stat({ n, label, bg, onPress }: { n: number; label: string; bg: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ flex: 1, backgroundColor: bg, borderRadius: radii.card, padding: 12, opacity: pressed ? 0.8 : 1 })}>
      <Text style={{ color: dark.ink, fontSize: 24, fontWeight: '700' }}>{n}</Text>
      <Text style={{ color: dark.ink, fontSize: 12, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

/** Things used up but kept in their place at 0: on the list already, or one tap to put them there. */
function UsedUp({ items }: { items: (StockItem & { on_list: boolean })[] }) {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const add = useMutation({ mutationFn: putOnList, onSuccess: () => qc.invalidateQueries() });
  // Swipe (#185): right puts it on the list, left takes the empty row away.
  const drop = useMutation({ mutationFn: (sid: number) => api.deleteStock(sid), onSuccess: () => qc.invalidateQueries() });
  return (
    <>
      <SectionTitle>{t('home.usedUp')}</SectionTitle>
      <View>
        {items.slice(0, 8).map((i) => (
          <SwipeRow key={i.id}
            right={i.on_list ? undefined : { label: t('home.toList'), glyph: 'list', colour: swipeColours.add, run: () => add.mutate(i.product_id) }}
            left={{ label: t('home.swipeRemove'), glyph: 'trash', colour: swipeColours.remove, run: () => drop.mutate(i.id) }}>
          <Pressable onPress={() => nav.go({ name: 'item', id: i.product_id })}
            style={({ pressed }) => [s.row, { borderTopWidth: 1, borderColor: dark.line, paddingVertical: 10, opacity: pressed ? 0.7 : 1 }]}>
            <View style={{ width: 42, height: 42, borderRadius: radii.button, borderWidth: 1.5, borderColor: dark.lineStrong, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={i.icon} color={dark.muted} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.text} numberOfLines={1}>{i.product_name}</Text>
              <Text style={s.muted} numberOfLines={1}>{i.place_name}</Text>
            </View>
            {i.on_list ? <Pill colour={accents.mint}>{t('home.isOnList')}</Pill>
              : <Button small kind="quiet" icon="list" label={t('home.toList')} disabled={add.isPending} onPress={() => add.mutate(i.product_id)} />}
          </Pressable>
          </SwipeRow>
        ))}
      </View>
    </>
  );
}
