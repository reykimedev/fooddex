import {
  accents, categoryColour, colourNames, dark, expiryColour, expiryKey, icons, radii, suggestIcon, type Colour, type ListEntry, type Product,
} from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, ScrollView, View } from 'react-native';
import { api } from './api';
import { useNav } from './nav';
import { PriceCard } from './PriceCard';
import {
  BackHeader, Button, Card, Check, Chip, Choice, Empty, Field, Glyph, Icon, IconButton, s, SectionTitle, Sheet, Stepper, Text, useWide,
} from './ui';

/** An item's own colour, or its category's when it has none. */
export function itemColour(p: { colour?: Colour | null; category: string }): Colour {
  return p.colour ?? categoryColour(p.category);
}

/** One product: how many at home, the batches and where they are, and the restock rules. */
export function ItemScreen({ id }: { id: number }) {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const product = useQuery({ queryKey: ['product', id], queryFn: () => api.product(id) });
  const stock = useQuery({ queryKey: ['stock', { product: id }], queryFn: () => api.stock({ product_id: id }) });
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const [added, setAdded] = useState<ListEntry | null>(null);
  const [editing, setEditing] = useState(false);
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
  const c = accents[itemColour(p)];
  const soonest = batches.find((b) => b.days_left !== null);
  const k = soonest ? expiryKey(soonest.days_left) : null;
  const where = [...new Set(batches.map((b) => b.place_name))].join(' · ');

  return (
    <View style={s.screen}>
      <BackHeader title="" kicker={where || t('item.notAtHome')}
        right={<IconButton glyph="edit" label={t('item.edit')} onPress={() => setEditing(true)} />}>
        <View style={[s.row, { alignItems: 'flex-start', gap: 14 }]}>
          <Pressable onPress={() => setEditing(true)} accessibilityRole="button" accessibilityLabel={t('item.editLook')}
            style={{ width: 88, height: 88, borderRadius: radii.card, borderWidth: 1.5, borderColor: c, backgroundColor: dark.surface, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
            {p.image_url ? <Image source={{ uri: p.image_url }} style={{ width: 88, height: 88 }} accessibilityLabel={p.name} />
              : <Icon name={p.icon} size={44} color={c} />}
          </Pressable>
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
        <PriceCard productId={id} />
        <Button kind="quiet" icon="book" label={t('catalog.open')} onPress={() => nav.go({ name: 'catalog' })} />
        {p.source === 'off' && <Text style={s.muted}>{t('item.fromOff')}</Text>}
      </ScrollView>
      <ItemSheet product={p} open={editing} onClose={() => setEditing(false)} />
    </View>
  );
}

/** Change an item's name, category, icon and colour. Used on the item page, in places and in the catalog. */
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
  const [icon, setIcon] = useState(product.icon ?? suggestIcon(product.name));
  const [colour, setColour] = useState<Colour | null>(product.colour);
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const save = useMutation({
    mutationFn: () => api.updateProduct(product.id, { name: name.trim(), category, icon, colour }),
    onSuccess: () => { qc.invalidateQueries(); onDone(); },
  });
  const shown = accents[colour ?? categoryColour(category)];
  // The icon that fits the name comes first, then the rest.
  const hint = suggestIcon(name);
  const all = [hint, ...Object.keys(icons).filter((k) => k !== hint)];
  const categories = [...new Set([...(cats.data ?? []), category])];
  return (
    <ScrollView style={{ maxHeight: 560 }} contentContainerStyle={{ gap: 14 }} keyboardShouldPersistTaps="handled">
      <View style={[s.row, { gap: 12 }]}>
        <View style={{ width: 52, height: 52, borderRadius: radii.button, borderWidth: 1.5, borderColor: shown, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={28} color={shown} />
        </View>
        <Field value={name} onChange={setName} placeholder={t('item.name')} />
      </View>
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 12, color: dark.muted }}>{t('place.colour')}</Text>
        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <Pressable onPress={() => setColour(null)} accessibilityRole="radio" accessibilityState={{ selected: colour === null }}
            style={{ height: 36, paddingHorizontal: 12, borderRadius: 18, justifyContent: 'center', borderWidth: 2, borderColor: colour === null ? dark.text : dark.lineStrong }}>
            <Text style={{ fontSize: 13, fontWeight: '600' }}>{t('item.colourAuto')}</Text>
          </Pressable>
          {colourNames.filter((c) => c !== 'green').map((c) => (
            <Pressable key={c} onPress={() => setColour(c)} accessibilityRole="radio" accessibilityState={{ selected: c === colour }} accessibilityLabel={c}
              style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: accents[c], borderWidth: 3, borderColor: c === colour ? dark.text : 'transparent' }} />
          ))}
        </View>
      </View>
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 12, color: dark.muted }}>{t('place.icon')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {all.map((ic) => (
            <Pressable key={ic} onPress={() => setIcon(ic)} accessibilityRole="radio" accessibilityState={{ selected: ic === icon }} accessibilityLabel={ic}
              style={{ width: 44, height: 44, borderRadius: radii.button, borderWidth: 1.5, borderColor: ic === icon ? shown : dark.line, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={ic} size={22} color={ic === icon ? shown : dark.muted} />
            </Pressable>
          ))}
        </View>
      </View>
      <Choice label={t('item.category')} value={category} onChange={setCategory} options={categories.map((c) => [c, c])} />
      <Button label={t('common.save')} disabled={!name.trim() || save.isPending} onPress={() => save.mutate()} />
      <Pressable onPress={() => { onDone(); nav.go({ name: 'catalog' }); }} hitSlop={8} style={[s.row, { justifyContent: 'center', gap: 6 }]}>
        <Glyph name="book" size={16} color={accents.mint} />
        <Text style={s.link}>{t('catalog.open')}</Text>
      </Pressable>
    </ScrollView>
  );
}

/** All items the household knows, as tiles by category (like the list mockup): find one, open it, change its look. */
export function CatalogScreen() {
  const { t } = useTranslation();
  const nav = useNav();
  const wide = useWide();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Product | null>(null);
  const products = useQuery({ queryKey: ['products', q], queryFn: () => api.products(q) });
  const groups = new Map<string, Product[]>();
  for (const p of products.data ?? []) groups.set(p.category, [...(groups.get(p.category) ?? []), p]);
  const tile = wide ? '18.6%' : '31.5%';
  return (
    <View style={s.screen}>
      <BackHeader title={t('catalog.title')} kicker={t('place.items', { count: products.data?.length ?? 0 })}>
        <Field value={q} onChange={setQ} placeholder={t('catalog.search')} />
      </BackHeader>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Text style={s.muted}>{t('catalog.hint')}</Text>
        {products.data?.length === 0 && <Empty>{q ? t('catalog.none') : t('catalog.empty')}</Empty>}
        {[...groups].map(([cat, items]) => {
          const cc = accents[categoryColour(cat)];
          return (
            <View key={cat} style={{ gap: 8 }}>
              <View style={[s.row, { gap: 8 }]}>
                <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: cc }} />
                <Text style={{ fontSize: 12, fontWeight: '700', letterSpacing: 1, color: dark.muted }}>{cat.toUpperCase()}</Text>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {items.map((p) => {
                  const c = accents[itemColour(p)];
                  return (
                    <Pressable key={p.id} onPress={() => nav.go({ name: 'item', id: p.id })} onLongPress={() => setEditing(p)}
                      accessibilityRole="button" accessibilityLabel={p.name}
                      style={({ pressed }) => ({ width: tile, aspectRatio: 1, borderRadius: radii.card, borderWidth: 1.5, borderColor: c, backgroundColor: dark.surface,
                        alignItems: 'center', justifyContent: 'center', gap: 6, padding: 6, opacity: pressed ? 0.8 : 1 })}>
                      <Icon name={p.icon ?? suggestIcon(p.name)} size={30} color={c} />
                      <Text numberOfLines={2} style={{ fontSize: 13, fontWeight: '600', textAlign: 'center' }}>{p.name}</Text>
                      {p.in_stock > 0 && <Text style={{ fontSize: 11, color: dark.muted }}>{t('catalog.atHome', { n: p.in_stock })}</Text>}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          );
        })}
      </ScrollView>
      <ItemSheet product={editing} open={!!editing} onClose={() => setEditing(null)} />
    </View>
  );
}
