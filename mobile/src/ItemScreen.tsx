import {
  accents, brand, categoryColour, dark, expiryColour, expiryKey, itemIcon, radii, suggestIcon, type Colour, type ListEntry, type Product, type StockItem,
} from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, Image, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { api } from './api';
import { useManualRefresh } from './refresh';
import { FavouriteStar } from './Favourites';
import { ItemIdentity } from './ItemIdentity';
import { useNav } from './nav';
import { MinFill } from './MinFill';
import { OpenedDays } from './OpenedDays';
import { PriceCard } from './PriceCard';
import { commitRemoval, RemoveForm } from './RemoveForm';
import { SwipeRow, swipeColours } from './SwipeRow';
import { useTabSwipe } from './tabSwipe';
import { putOnList } from './toList';
import { BatchPackages, batchSize, FillBar, OpenTwice, StockSheet } from './StockSheet';
import { CategorySelect, useCategories } from './Categories';
import { LookPicker, ProductDetails, TypePicker } from './TypeScreen';
import { AutoSaveFoot, TYPING_MS, useAutoSave } from './useAutoSave';
import {
  BackHeader, Button, Card, Check, Chip, Empty, Field, Glyph, Icon, IconButton, s, SectionTitle, Segmented, Sheet, SheetScroll, Stepper, Text,
} from './ui';

/** An item's own colour, or its category's when it has none. */
export function itemColour(p: { colour?: Colour | null; category: string }): Colour {
  return p.colour ?? categoryColour(p.category);
}

/** One product: how many at home, the batches and where they are, and the restock rules. */
export function ItemScreen({ id }: { id: number }) {
  const { t, i18n } = useTranslation();
  const cats = useCategories();
  const nav = useNav();
  const qc = useQueryClient();
  const product = useQuery({ queryKey: ['product', id], queryFn: () => api.product(id) });
  const stock = useQuery({ queryKey: ['stock', { product: id }], queryFn: () => api.stock({ product_id: id }) });
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const overview = useQuery({ queryKey: ['overview'], queryFn: api.overview });
  const [added, setAdded] = useState<ListEntry | null>(null);
  // The last one of a well-rated product is gone and no rule listed it: offer to.
  const [rated, setRated] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [tab, setTab] = useState<'stock' | 'details' | 'prices'>('stock');
  const [batch, setBatch] = useState<StockItem | null>(null);
  const swipeTabs = useTabSwipe(['stock', 'details', 'prices'] as const, tab, setTab);
  const refresh = () => qc.invalidateQueries();
  // Pull down and Retry give up waiting after a few seconds when the server is down.
  const { refreshing: pulling, refresh: pull } = useManualRefresh();

  const batches = stock.data ?? [];
  const total = batches.reduce((n, b) => n + b.quantity, 0);
  const first = batches[0];
  // Minus takes from a batch that still has some (rows used up stay at 0 in their place).
  const usable = batches.find((b) => b.quantity > 0);
  const use = useMutation({
    mutationFn: () => api.useStock(usable!.id, 1),
    onSuccess: (r) => { setAdded(r.added_to_list); setRated(r.suggest?.stars ?? null); refresh(); },
  });
  const listAgain = useMutation({ mutationFn: () => putOnList(id), onSuccess: refresh });
  // Swipes on one batch (#151): right adds one to it, left uses one from it, far left asks to remove it.
  const useFrom = useMutation({
    mutationFn: (b: StockItem) => api.useStock(b.id, 1),
    onSuccess: (r) => { setAdded(r.added_to_list); setRated(r.suggest?.stars ?? null); refresh(); },
  });
  const addTo = useMutation({
    mutationFn: (b: StockItem) => api.addStock({ product_id: id, place_id: b.place_id, quantity: 1, unit: b.unit, expires_on: b.expires_on }),
    onSuccess: () => { setAdded(null); refresh(); },
  });
  const [removing, setRemoving] = useState<StockItem | null>(null);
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
    mutationFn: (patch: { min_stock?: number; min_fill?: number; auto_list?: boolean; type_id?: number | null; opened_days?: number | null; favourite?: boolean }) => api.updateProduct(id, patch),
    onSuccess: refresh,
  });

  // Its item's opened rule, the fallback for its own (#48).
  const typeId = product.data?.type_id ?? null;
  const itemType = useQuery({ queryKey: ['type', typeId], queryFn: () => api.itemType(typeId!), enabled: typeId !== null });
  const typeRule = itemType.data?.opened_days ?? null;
  const p = product.data;
  if (!p) return <View style={s.screen}><BackHeader title="…" />{product.isError && <View style={s.content}><Empty>{t('common.error')}</Empty><Button small kind="quiet" label={t('place.retry')} disabled={pulling} onPress={pull} style={{ alignSelf: 'center' }} /></View>}</View>;
  const c = accents[itemColour(p)];
  const soonest = batches.find((b) => b.days_left !== null);
  const k = soonest ? expiryKey(soonest.days_left) : null;
  const where = [...new Set(batches.map((b) => b.place_name))].join(' · ');

  return (
    <View style={s.screen}>
      <BackHeader title="" crumb={p.name} kicker={where || t('item.notAtHome')}
        right={<View style={{ flexDirection: 'row', gap: 6 }}><FavouriteStar on={p.favourite} onPress={() => update.mutate({ favourite: !p.favourite })} /><IconButton glyph="edit" label={t('item.edit')} onPress={() => setEditing(true)} /></View>}>
        <View style={[s.row, { alignItems: 'flex-start', gap: 14 }]}>
          <Pressable onPress={() => setEditing(true)} accessibilityRole="button" accessibilityLabel={t('item.editLook')}
            style={{ width: 88, height: 88, borderRadius: radii.card, borderWidth: 1.5, borderColor: c, backgroundColor: dark.surface, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
            {(p.details.image_front ?? p.image_url) ? <Image source={{ uri: (p.details.image_front ?? p.image_url)! }} style={{ width: 88, height: 88 }} accessibilityLabel={p.name} />
              : <Icon name={itemIcon(p.icon, p.name, p.category)} size={44} color={c} />}
          </Pressable>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ fontSize: 22, fontWeight: '700', letterSpacing: -0.5 }}>{p.name}</Text>
            <Text style={s.muted}>{[p.brand, cats.name(p.category), itemType.data?.subcategory && cats.name(itemType.data.subcategory)].filter(Boolean).join(' · ')}</Text>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
              {k && soonest && <Chip tone="mint">{`${soonest.quantity} · ${t(k.key, { count: k.count })}`}</Chip>}
              {p.min_stock > 0 && <Chip>{t('item.min', { n: p.min_stock })}</Chip>}
            </View>
            <View style={[s.row, { gap: 10, marginTop: 4, flexWrap: 'wrap' }]}>
              {p.type_id !== null && (
                <Pressable onPress={() => nav.go({ name: 'type', id: p.type_id! })} hitSlop={6} accessibilityRole="link">
                  <Text style={s.link}>{(i18n.language.startsWith('de') ? p.type_name_de : p.type_name_en) ?? p.type_name_de ?? t('type.item')}</Text>
                </Pressable>
              )}
              <Pressable onPress={() => setPicking(true)} hitSlop={6} accessibilityRole="button">
                <Text style={[s.link, { color: dark.muted }]}>{t(p.type_id !== null ? 'type.change' : 'type.pick')}</Text>
              </Pressable>
            </View>
          </View>
        </View>
        <Segmented value={tab} onChange={setTab} style={{ marginTop: 12 }}
          options={[['stock', t('item.tabStock'), total], ['details', t('item.tabDetails')], ['prices', t('item.tabPrices')]]} />
      </BackHeader>
      <Animated.View {...swipeTabs.handlers} style={[{ flex: 1 }, swipeTabs.style]}>
      <ScrollView contentContainerStyle={[s.content, tab === 'stock' && { paddingBottom: 110 }]} refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} tintColor={accents.mint} />}>
        {tab === 'stock' && <>

        {added && (
          <View style={{ backgroundColor: '#17381F', borderRadius: radii.card, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Glyph name="check" size={18} color={accents.mint} />
            <Text style={{ flex: 1, fontSize: 14 }}>
              <Text style={{ fontWeight: '700', color: accents.mint }}>{t(added.reason === 'restock' ? 'item.belowMin' : 'item.lastUsed')}</Text> {t('item.addedToList')}
            </Text>
            <Pressable onPress={() => undo.mutate()} hitSlop={8}><Text style={{ color: accents.mint, fontWeight: '700' }}>{t('common.undo')}</Text></Pressable>
          </View>
        )}

        {rated !== null && (
          <View style={{ backgroundColor: brand.greenDeep, borderRadius: radii.card, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Glyph name={listAgain.isSuccess ? 'check' : 'list'} size={18} color={accents.mint} />
            <Text style={{ flex: 1, fontSize: 14 }}>{listAgain.isSuccess ? t('item.ratedAdded') : t('item.ratedAgain', { stars: rated })}</Text>
            {!listAgain.isSuccess && (
              <Pressable onPress={() => listAgain.mutate()} disabled={listAgain.isPending} hitSlop={8} accessibilityRole="button">
                <Text style={{ color: accents.mint, fontWeight: '700' }}>{t('item.ratedAdd')}</Text>
              </Pressable>
            )}
          </View>
        )}

        <SectionTitle>{t('item.batches')}</SectionTitle>
        {batches.length === 0 ? <Empty>{t('item.noBatches')}</Empty> : (
          <Card style={{ paddingVertical: 4, gap: 0 }}>
            {batches.map((b, n) => {
              const bk = expiryKey(b.days_left);
              const bc = accents[expiryColour(b.days_left)];
              return [
                <SwipeRow key={b.id}
                  right={{ label: t('place.swipeAdd'), glyph: 'plus', colour: swipeColours.add, run: () => addTo.mutate(b) }}
                  left={b.quantity > 0 ? { label: t('place.swipeUse'), glyph: 'minus', colour: swipeColours.use, run: () => useFrom.mutate(b) } : undefined}
                  longLeft={{ label: t('place.swipeRemove'), glyph: 'trash', colour: swipeColours.remove, run: () => setRemoving(b) }}>
                <Pressable onPress={() => setBatch(b)} accessibilityRole="button" accessibilityHint={t('stock.edit')}
                  style={[s.row, { paddingVertical: 11, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: b.days_left !== null ? bc : dark.faint }} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.text}>{batchSize(b) ?? `${b.quantity}${b.unit !== 'pcs' ? ` ${b.unit}` : ''}`}</Text>
                    <Text style={s.muted}>{bk ? t(bk.key, { count: bk.count }) : t('place.noDate')}{b.opened_on ? ` · ${t('place.opened')}` : ''}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Text style={{ color: dark.muted, fontSize: 13 }}>{b.place_name}</Text>
                    <FillBar percent={b.fill_percent} />
                  </View>
                </Pressable>
                </SwipeRow>,
                <BatchPackages key={`p${b.id}`} item={b} onPress={() => setBatch(b)} />,
              ];
            })}
          </Card>
        )}

        <OpenTwice groups={(overview.data?.open_twice ?? []).filter((g) => g.some((i) => i.product_id === id))} />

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
          <View style={s.divider} />
          <MinFill value={p.min_fill} onChange={(v) => update.mutate({ min_fill: v })} />
          <View style={s.divider} />
          <OpenedDays value={p.opened_days} onChange={(d) => update.mutate({ opened_days: d })}
            fallback={typeRule ?? p.opened_days_suggested} fallbackFrom={typeRule ? 'item' : 'storage'} />
        </Card>
        </>}
        {tab === 'details' && <>
          <ItemIdentity product={p} onEditLook={() => setEditing(true)} />
          <ProductDetails product={p} />
          <Button kind="quiet" icon="book" label={t('catalog.open')} onPress={() => nav.go({ name: 'catalog' })} />
        </>}
        {tab === 'prices' && <PriceCard productId={id} />}
      </ScrollView>
      </Animated.View>
      {/* How many at home, with minus and plus pinned at the bottom in thumb reach (#185). */}
      {tab === 'stock' && (
        <Card style={[s.row, { position: 'absolute', left: 16, right: 16, bottom: 12, justifyContent: 'space-between', borderWidth: 1, borderColor: dark.lineStrong, elevation: 4 }]}>
          <View>
            <Text style={s.muted}>{t('item.atHome')}</Text>
            <Text style={{ fontSize: 30, fontWeight: '700' }}>{Number.isInteger(total) ? total : total.toFixed(1)}</Text>
          </View>
          <Stepper value={total} onMinus={() => usable && use.mutate()} onPlus={() => add.mutate()} big hideValue />
        </Card>
      )}
      <ItemSheet product={p} open={editing} onClose={() => setEditing(false)} />
      <Sheet open={removing !== null} onClose={() => setRemoving(null)}>
        {removing && <RemoveForm place={removing.place_name} items={[removing]}
          onDone={(r) => { setRemoving(null); if (r) void commitRemoval(r).finally(refresh); }} />}
      </Sheet>
      <StockSheet item={batch} onClose={() => setBatch(null)} onOpenPlace={batch ? ((placeId) => () => nav.go({ name: 'place', id: placeId }))(batch.place_id) : undefined} />
      <TypePicker open={picking} onClose={() => setPicking(false)} initial={(i18n.language.startsWith('de') ? p.type_name_de : p.type_name_en) ?? p.name.replace(/\s*\d.*$/, '')} onPick={(x) => update.mutate({ type_id: x.id })} />
    </View>
  );
}

/** Change an item's name, category, icon and colour; each change saves by itself. Used on the item page, in places and in the catalog. */
export function ItemSheet({ product, open, onClose }: { product: Product | null | undefined; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open && !!product} onClose={onClose}>
      {product && <ItemForm key={product.id} product={product} onDone={onClose} />}
    </Sheet>
  );
}

/** Same, but loads the item first: for rows that only know the item's id. */
export function ItemSheetById({ id, onClose }: { id: number | null; onClose: () => void }) {
  const product = useQuery({ queryKey: ['product', id], queryFn: () => api.product(id!), enabled: id !== null });
  return <ItemSheet product={id !== null ? product.data : null} open={id !== null} onClose={onClose} />;
}

function ItemForm({ product, onDone }: { product: Product; onDone: () => void }) {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const [name, setName] = useState(product.name);
  const [category, setCategory] = useState(product.category);
  // Until one is picked, the icon follows the name.
  const [picked, setIcon] = useState(product.icon);
  const icon = picked ?? suggestIcon(name);
  const [colour, setColour] = useState<Colour | null>(product.colour);
  const { auto, state } = useAutoSave<Pick<Product, 'name' | 'category' | 'icon' | 'colour'>>(
    (patch) => api.updateProduct(product.id, patch).then(() => { void qc.invalidateQueries(); }));
  const rename = (v: string) => {
    setName(v);
    if (v.trim()) auto.change({ name: v.trim() }, TYPING_MS); else auto.drop('name');
  };
  const shown = accents[colour ?? categoryColour(category)];
  return (
    <SheetScroll style={{ maxHeight: 560 }} contentContainerStyle={{ gap: 14 }} keyboardShouldPersistTaps="handled">
      <View style={[s.row, { gap: 12 }]}>
        <View style={{ width: 52, height: 52, borderRadius: radii.button, borderWidth: 1.5, borderColor: shown, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={32} color={shown} />
        </View>
        <Field value={name} onChange={rename} placeholder={t('item.name')} />
      </View>
      <CategorySelect label={t('item.category')} value={category} onChange={(c) => { setCategory(c ?? 'Other'); auto.change({ category: c ?? 'Other' }); }} />
      <LookPicker name={name} icon={icon} colour={colour} auto={categoryColour(category)}
        onIcon={(i) => { setIcon(i); auto.change({ icon: i }); }} onColour={(c) => { setColour(c); auto.change({ colour: c }); }} />
      <AutoSaveFoot state={state} noName={!name.trim()} onRetry={() => void auto.flush()} onDone={onDone} />
      <Pressable onPress={() => { onDone(); nav.go({ name: 'catalog' }); }} hitSlop={8} style={[s.row, { justifyContent: 'center', gap: 6 }]}>
        <Glyph name="book" size={16} color={accents.mint} />
        <Text style={s.link}>{t('catalog.open')}</Text>
      </Pressable>
    </SheetScroll>
  );
}
