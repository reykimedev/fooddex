import { accents, ApiError, brand, dark, itemIcon, matchLevel, productLook, radii, rankSearch, starsLabel, typeLook, typeName, type HistoryEntry, type Product } from '@fooddex/core';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { api } from './api';
import { ItemLook, lookColour } from './ItemLook';
import { AddPhoto } from './NewProduct';
import { useNav } from './nav';
import { putOnList } from './toList';
import { Button, Chip, Field, Glyph, Icon, IconButton, Note, s, Text } from './ui';

const STAR = 'M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z';

export function Star({ on, size = 16 }: { on: boolean; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={on ? accents.butter : 'none'} stroke={on ? accents.butter : dark.faint}
      strokeWidth={1.8} strokeLinejoin="round">
      <Path d={STAR} />
    </Svg>
  );
}

function Stars({ value, size }: { value: number | null; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 1 }}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} on={value != null && n <= Math.round(value)} size={size} />)}
    </View>
  );
}

const day = (iso: string | null, lang: string) =>
  iso ? new Date(iso).toLocaleDateString(lang === 'de' ? 'de-CH' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

/**
 * Check a product (scanner, "Check" tab): is it at home and where, what each member thought of it, and
 * whether the household put it on never buy. Rating and never buy can be changed right here.
 */
export function CheckPanel({ productId, initial, onClose }: { productId: number; initial?: HistoryEntry; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const key = ['history', 'product', productId];
  const q = useQuery({ queryKey: key, queryFn: () => api.checkProduct(productId), initialData: initial });
  const h = q.data;
  const [stars, setStars] = useState<number | null | undefined>(undefined);
  const [note, setNote] = useState<string | undefined>(undefined);
  const myStars = stars === undefined ? h?.my_rating?.stars ?? null : stars;
  const myNote = note ?? h?.my_rating?.note ?? '';
  const changed = stars !== undefined || note !== undefined;
  const after = (e: HistoryEntry) => {
    qc.setQueryData(key, e);
    qc.invalidateQueries({ queryKey: ['history'] });
  };
  const rate = useMutation({
    mutationFn: (r: { stars: number | null; note: string | null }) => api.rateProduct(productId, r),
    onSuccess: (e) => { after(e); setStars(undefined); setNote(undefined); },
  });
  const never = useMutation({ mutationFn: (v: boolean) => api.setNeverBuy(productId, v), onSuccess: after });
  const add = useMutation({ mutationFn: () => api.addToHistory(productId), onSuccess: after });
  // None left at home? Put it on the shopping list right from here (#280).
  const toList = useMutation({ mutationFn: () => putOnList(productId), onSuccess: () => qc.invalidateQueries({ queryKey: ['list'] }) });
  const error = rate.error ?? never.error ?? add.error ?? toList.error ?? q.error;

  if (!h) return <Text style={s.muted}>…</Text>;
  const p = h.product;
  const have = h.stock.reduce((n, b) => n + b.quantity, 0);
  const others = h.ratings.filter((r) => !r.mine);
  return (
    <View style={{ gap: 14 }}>
      <View style={[s.row, { alignItems: 'flex-start' }]}>
        <ProductThumb product={p} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 18, fontWeight: '700' }}>{p.name}</Text>
          <Text style={s.muted}>{[p.brand, p.barcode].filter(Boolean).join(' · ')}</Text>
          {h.average_stars != null && (
            <View style={[s.row, { gap: 6 }]}>
              <Stars value={h.average_stars} size={14} />
              <Text style={s.muted}>{t('history.average', { stars: starsLabel(h.average_stars) })}</Text>
            </View>
          )}
        </View>
        <IconButton glyph="close" label={t('common.close')} onPress={onClose} size={36} />
      </View>

      <AddPhoto product={p} onUploaded={() => qc.invalidateQueries({ queryKey: key })} />

      {h.never_buy && (
        <Note tone="rose">{h.never_buy_by ? t('history.neverBuyBy', { name: h.never_buy_by }) : t('history.neverBuy')}</Note>
      )}

      {/* At home: stock is separate from the history, so this may be nothing. */}
      <View style={{ gap: 6 }}>
        <Text style={{ fontWeight: '700', color: have > 0 ? accents.mint : dark.muted }}>
          {have > 0 ? t('history.atHome', { count: have }) : t('history.noneAtHome')}
        </Text>
        {h.stock.map((b) => (
          <Text key={b.id} style={s.muted}>{`${b.quantity} ${b.unit} · ${b.place_name}`}</Text>
        ))}
        <Text style={s.muted}>
          {[
            h.last_added_at ? t('history.lastAdded', { date: day(h.last_added_at, i18n.language) }) : null,
            h.last_bought_at ? t('history.lastBought', { date: day(h.last_bought_at, i18n.language) }) : null,
          ].filter(Boolean).join(' · ') || (h.in_history ? '' : t('history.notInHistory'))}
        </Text>
        {!h.in_history && <Button icon="plus" label={t('history.add')} disabled={add.isPending} onPress={() => add.mutate()} />}
        <Button kind="outline" icon={toList.isSuccess ? 'check' : 'list'} label={toList.isSuccess ? t('history.onList') : t('history.toList')}
          disabled={toList.isPending || toList.isSuccess} onPress={() => toList.mutate()} />
      </View>

      <View style={{ gap: 8 }}>
        <Text style={s.h2}>{t('history.ratings')}</Text>
        {others.length === 0 && !h.my_rating && <Text style={s.muted}>{t('history.noRatings')}</Text>}
        {others.map((r) => (
          <View key={r.user_id} style={{ gap: 2 }}>
            <View style={[s.row, { gap: 8 }]}>
              <Text style={{ fontWeight: '600' }}>{r.user_name}</Text>
              {r.stars != null && <Stars value={r.stars} size={14} />}
            </View>
            {!!r.note && <Text style={s.muted}>{r.note}</Text>}
          </View>
        ))}
      </View>

      <SimilarProducts productId={productId} onOpen={(id) => nav.go({ name: 'item', id })} />

      <View style={{ gap: 10, padding: 12, borderRadius: radii.card, borderWidth: 1, borderColor: dark.lineStrong }}>
        <Text style={{ fontWeight: '700' }}>{t('history.yourRating')}</Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Pressable key={n} onPress={() => setStars(myStars === n ? null : n)} hitSlop={4} accessibilityRole="radio"
              accessibilityLabel={t('history.star', { count: n })} accessibilityState={{ selected: myStars === n }}
              style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
              <Star on={myStars != null && n <= myStars} size={30} />
            </Pressable>
          ))}
        </View>
        <Field label={t('history.note')} value={myNote} onChange={(v) => setNote(v.slice(0, 200))} placeholder={t('history.notePlaceholder')} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {h.my_rating && (
            <Button kind="quiet" label={t('history.clear')} style={{ flex: 1 }} disabled={rate.isPending}
              onPress={() => rate.mutate({ stars: null, note: null })} />
          )}
          <Button label={rate.isSuccess && !changed ? t('history.saved') : t('history.save')} style={{ flex: 1 }}
            disabled={!changed || rate.isPending} onPress={() => rate.mutate({ stars: myStars, note: myNote.trim() || null })} />
        </View>
      </View>

      <Button kind={h.never_buy ? 'outline' : 'danger'} label={h.never_buy ? t('history.unmarkNeverBuy') : t('history.markNeverBuy')}
        disabled={never.isPending} onPress={() => never.mutate(!h.never_buy)} />
      <Button kind="quiet" icon="next" label={t('history.openItem')} onPress={() => nav.go({ name: 'item', id: p.id })} />
      {error && <Note tone="rose">{error instanceof ApiError ? error.message : t('common.error')}</Note>}
    </View>
  );
}

export function ProductThumb({ product, size = 64 }: { product: Product; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: radii.card, backgroundColor: brand.green, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {product.image_url ? <Image source={{ uri: product.image_url }} style={{ width: size, height: size }} />
        : <Icon name={itemIcon(product.icon, product.name, product.category)} size={size / 2} color={lookColour(product)} />}
    </View>
  );
}

/** Products like this one that the household has had: a new mustard shows the mustards already rated. Nothing when none. */
function SimilarProducts({ productId, onOpen }: { productId: number; onOpen: (productId: number) => void }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['history', 'similar', productId], queryFn: () => api.similarProducts(productId), retry: false });
  if (!q.data?.length) return null;
  return (
    <View style={{ gap: 4 }}>
      <Text style={s.h2}>{t('history.similar')}</Text>
      {q.data.map((h) => (
        <Pressable key={h.product.id} onPress={() => onOpen(h.product.id)} accessibilityRole="button"
          style={({ pressed }) => [s.row, { minHeight: 52, borderBottomWidth: 1, borderColor: dark.line, opacity: pressed ? 0.7 : 1 }]}>
          <ProductThumb product={h.product} size={36} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.text} numberOfLines={1}>{h.product.name}</Text>
            {h.average_stars != null ? <Stars value={h.average_stars} size={12} />
              : <Text style={[s.muted, { fontSize: 13 }]}>{t('history.noRatings')}</Text>}
          </View>
          {h.never_buy && <Chip tone="rose">{t('history.neverBuy')}</Chip>}
        </Pressable>
      ))}
    </View>
  );
}

/** Search results in the Check tab: every product (in stock, in the history or not), with what the history says. */
export function CheckResults({ q, onPick, onPickItem }: {
  q: string; onPick: (productId: number, entry?: HistoryEntry) => void; onPickItem?: (typeId: number) => void;
}) {
  const { t, i18n } = useTranslation();
  // The last answer stays while the next letter is looked up, so the rows don't blink away on every key.
  // Every product, searched here on the device (#254): best match first, a name in either language counting.
  const all = useQuery({ queryKey: ['products', ''], queryFn: () => api.products(''), enabled: !!q });
  const products = { data: useMemo(() => (q ? rankSearch(all.data ?? [], q, productLook, 50) : []), [all.data, q]), isLoading: all.isLoading };
  const hist = useQuery({ queryKey: ['history', 'search', q], queryFn: () => api.history(q), enabled: !!q, placeholderData: keepPreviousData });
  // Items (Milk, Mustard) too, when the caller can open one; a barcode only finds products.
  const wantItems = !!onPickItem && !/^\d{8,14}$/.test(q);
  const types = useQuery({ queryKey: ['types', ''], queryFn: () => api.types(''), enabled: !!q && wantItems });
  // The closest names first, in either language: "milk" puts Milk before Milk rolls.
  const items = wantItems && q ? rankSearch(types.data ?? [], q, (ty) => typeLook(ty, typeName(ty, i18n.language)), 8) : [];
  const byId = new Map((hist.data ?? []).map((h) => [h.product.id, h]));
  // Best match first; at the same match, what the household has had (last bought first) before the rest.
  const had = new Map((hist.data ?? []).map((h, n) => [h.product.id, n]));
  const level = (p: Product) => matchLevel(productLook(p), q) ?? 6;
  const rows = [...(hist.data ?? []).map((h) => h.product), ...(products.data ?? []).filter((p) => !byId.has(p.id))]
    .map((p, n) => ({ p, n, level: level(p) }))
    .sort((a, b) => a.level - b.level || (had.has(a.p.id) ? 0 : 1) - (had.has(b.p.id) ? 0 : 1) || a.n - b.n)
    .map((x) => x.p);
  if (!q) return null;
  if (!products.isLoading && !hist.isLoading && !(wantItems && types.isLoading) && rows.length + items.length === 0) {
    return <Text style={s.muted}>{t('history.searchNone', { q })}</Text>;
  }
  const both = items.length > 0 && rows.length > 0;
  return (
    <View>
      {both && <Text style={[s.muted, { fontSize: 12, fontWeight: '700' }]}>{t('scan.checkItems')}</Text>}
      {items.map((ty) => {
        const name = typeName(ty, i18n.language) || ty.name_de;
        return (
          <Pressable key={`t${ty.id}`} onPress={() => onPickItem?.(ty.id)} accessibilityRole="button"
            style={({ pressed }) => [s.row, { minHeight: 58, borderBottomWidth: 1, borderColor: dark.line, opacity: pressed ? 0.7 : 1 }]}>
            <ItemLook item={{ name, category: ty.category, icon: ty.icon, colour: ty.colour }} dim={ty.in_stock <= 0} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={s.text} numberOfLines={1}>{name}</Text>
              <Text style={[s.muted, { fontSize: 13 }]} numberOfLines={1}>
                {ty.in_stock > 0 ? t('history.atHome', { count: ty.in_stock }) : t('history.noneAtHome')}
              </Text>
            </View>
            <Glyph name="next" size={18} color={dark.muted} />
          </Pressable>
        );
      })}
      {both && <Text style={[s.muted, { fontSize: 12, fontWeight: '700', marginTop: 12 }]}>{t('scan.checkProducts')}</Text>}
      {rows.map((p) => {
        const h = byId.get(p.id);
        return (
          <Pressable key={p.id} onPress={() => onPick(p.id, h)} accessibilityRole="button"
            style={({ pressed }) => [s.row, { minHeight: 58, borderBottomWidth: 1, borderColor: dark.line, opacity: pressed ? 0.7 : 1 }]}>
            <ProductThumb product={p} size={40} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={s.text} numberOfLines={1}>{p.name}</Text>
              <View style={[s.row, { gap: 6, flexWrap: 'wrap' }]}>
                {h?.average_stars != null && <Stars value={h.average_stars} size={12} />}
                <Text style={[s.muted, { fontSize: 13 }]} numberOfLines={1}>
                  {p.in_stock > 0 ? t('history.atHome', { count: p.in_stock }) : t('history.noneAtHome')}
                </Text>
              </View>
            </View>
            {h?.never_buy && <Chip tone="rose">{t('history.neverBuy')}</Chip>}
          </Pressable>
        );
      })}
    </View>
  );
}
