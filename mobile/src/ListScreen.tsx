import {
  accents, ApiError, categoryColour, dark, nearbyStores, radii, suggestIcon, type Colour, type ListDetail, type ListEntry, type Product, type ShoppingList, type Store,
} from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as Location from 'expo-location';
import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, RefreshControl, ScrollView, TextInput, View } from 'react-native';
import { api } from './api';
import { useNav } from './nav';
import { Button, Choice, Empty, Field, Glyph, Header, Icon, s, Sheet, Stepper, Text } from './ui';
import { ListTotalLine } from './ListTotalLine';

/** Tiles are at least this wide; a phone gets 4 per row, wider windows more. */
const TILE = 96;
const GAP = 8;

/** One tile on the list, in matches or in suggestions. */
interface Tile {
  key: string;
  name: string;
  icon: string;
  colour: string;
  sub?: string;
  badge?: string;
}

/** What tapping a match or suggestion adds. */
interface Pick { name: string; category?: string; product_id?: number; amount?: number; unit?: string }

/** List units and how far + and − move in each. */
const units = ['pcs', 'pack', 'g', 'kg', 'ml', 'l'] as const;
const step: Record<string, number> = { pcs: 1, pack: 1, g: 100, kg: 0.5, ml: 250, l: 0.5 };

/** "6 pcs", "1.5 kg": empty when no amount is set. */
function useAmountLabel() {
  const { t } = useTranslation();
  return (amount: number | null | undefined, unit: string | null | undefined) =>
    amount == null ? '' : `${Number.isInteger(amount) ? amount : amount.toFixed(1)} ${t(`list.unit.${unit ?? 'pcs'}`)}`;
}

/** "6 eggs", "1 kg apples", "2l milk": a typed amount in front of the name. */
export function parseAmount(text: string): Pick {
  const m = text.trim().match(/^(\d+(?:[.,]\d+)?)\s*(pcs|pack|g|kg|ml|l|x|×)?\s+(.+)$/i);
  if (!m) return { name: text.trim() };
  const unit = m[2]?.toLowerCase();
  return { name: m[3].trim(), amount: Number(m[1].replace(',', '.')), unit: unit && unit !== 'x' && unit !== '×' ? unit : undefined };
}

export function ListScreen() {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const lists = useQuery({ queryKey: ['lists'], queryFn: api.lists });
  const [picked, setPicked] = useState<number | undefined>();
  const listId = picked ?? lists.data?.[0]?.id;
  const [storeId, setStoreId] = useState<number | undefined>();
  const [near, setNear] = useState<{ listId: number; stores: Store[] } | undefined>();
  const current = lists.data?.find((l) => l.id === listId);
  const nearHere = near && near.listId === listId ? near.stores : [];
  const chosen = storeId ?? nearHere[0]?.id;
  const list = useQuery({ queryKey: ['list', listId, chosen], queryFn: () => api.list(listId!, chosen), enabled: !!listId });
  const linked = list.data?.stores;
  const [editing, setEditing] = useState<ListEntry | null>(null);
  const [pickingStore, setPickingStore] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [checking, setChecking] = useState(false);

  // Nearest of this list's stores; the position stays on the phone.
  useEffect(() => {
    if (!listId || !current?.auto_store || !linked?.some((st) => st.latitude != null)) return;
    let live = true;
    (async () => {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      if (!granted) return;
      const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (live) setNear({ listId, stores: nearbyStores(linked, p.coords) });
    })().catch(() => undefined);
    return () => { live = false; };
  }, [listId, current?.auto_store, linked]);

  const refresh = () => qc.invalidateQueries();
  const toggle = useMutation({ mutationFn: (e: ListEntry) => api.updateEntry(e.id, { done: !e.done }), onSuccess: refresh });
  const clear = useMutation({ mutationFn: () => api.clearDone(listId!), onSuccess: refresh });
  const l = list.data;
  const { open, done, aisleOf } = useMemo(() => split(l), [l]);
  // Brands of the exact products on the list (picked from scanned items).
  const catalog = useQuery({ queryKey: ['products', ''], queryFn: () => api.products(''), enabled: open.some((o) => o.entry.product_id != null) });
  const amountLabel = useAmountLabel();
  const brandOf = (e: ListEntry) => catalog.data?.find((p) => p.id === e.product_id)?.brand ?? undefined;

  const subtitle = l
    ? [l.open_count ? t('list.toBuy', { count: l.open_count }) : t('list.toBuyEmpty'),
      l.store ? `${l.store.label}, ${t('list.sortedByAisle')}` : t('list.sortedByCategory')].join(' · ')
    : '';

  return (
    <View style={s.screen}>
      <Header>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Pressable onPress={() => setSwitching(true)} accessibilityRole="button" accessibilityLabel={t('list.switchList')} style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={s.title} numberOfLines={1}>{current?.name ?? t('list.title')}</Text>
              <Glyph name="down" size={20} color={dark.muted} />
            </View>
            {!!subtitle && <Text style={s.muted} numberOfLines={1}>{subtitle}</Text>}
          </Pressable>
          <HeaderButton glyph="store" label={t('list.store')} onPress={() => setPickingStore(true)} />
          <HeaderButton glyph="user" label={t('list.account')} onPress={() => nav.tab('account')} />
        </View>
      </Header>

      {adding ? (
        <AddPanel list={l} text={text} onAdded={() => setText('')} />
      ) : (
        <ScrollView contentContainerStyle={[s.content, { paddingBottom: 24 }]}
          refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} tintColor={accents.mint} />}>
          {l && open.length > 0 && (
            <Grid>
              {open.map(({ entry: e, colour, onlyAt }) => (
                <EntryTile key={e.id} entry={e} colour={colour} sub={[amountLabel(e.amount, e.unit), e.note || brandOf(e) || (onlyAt ? t('list.onlyAtShort', { chain: onlyAt }) : '')].filter(Boolean).join(' · ') || undefined}
                  badge={e.reason === 'used_up' ? '0' : e.reason === 'restock' ? 'min' : undefined}
                  hint={t('list.longPress')} onPress={() => toggle.mutate(e)} onLongPress={() => setEditing(e)} />
              ))}
            </Grid>
          )}
          {l && open.length > 0 && (
            <Text style={s.muted}>{l.store ? t('list.aisleOrder', { store: l.store.label }) : t('list.categoryOrder')}</Text>
          )}
          {l && open.length > 0 && <ListTotalLine listId={l.id} storeId={l.store?.id} />}
          {l && open.length === 0 && <Empty>{t('list.empty')}</Empty>}

          {done.length > 0 && (
            <View style={{ gap: 10, marginTop: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={label}>{t('list.recent').toUpperCase()}</Text>
                <Pressable onPress={() => clear.mutate()} hitSlop={10} accessibilityRole="button">
                  <Text style={s.link}>{t('list.clear')}</Text>
                </Pressable>
              </View>
              <Grid>
                {done.map((e) => (
                  <EntryTile key={e.id} entry={e} colour={dark.lineStrong} onPress={() => toggle.mutate(e)} onLongPress={() => setEditing(e)} />
                ))}
              </Grid>
            </View>
          )}
        </ScrollView>
      )}

      {listId && (
        <AddBar text={text} setText={setText} adding={adding} setAdding={setAdding} list={l} listId={listId} onScan={() => setChecking(true)} />
      )}

      <DetailsSheet key={editing?.id ?? 0} entry={editing} aisle={editing ? aisleOf.get(editing.id) ?? null : null} store={l?.store ?? null}
        onToggle={(e) => toggle.mutate(e)} onClose={() => setEditing(null)} />
      {l && <CheckSheet open={checking} list={l} onClose={() => setChecking(false)} />}
      <ListsSheet open={switching} lists={lists.data ?? []} current={listId}
        onPick={(id) => { setPicked(id); setStoreId(undefined); setSwitching(false); }} onClose={() => setSwitching(false)} />
      {l && (
        <Sheet open={pickingStore} onClose={() => setPickingStore(false)}>
          <Text style={s.h2}>{t('list.pickStore')}</Text>
          <Choice value={l.store?.id ?? null} onChange={(id) => { setStoreId(id ?? undefined); setPickingStore(false); }}
            options={l.stores.map((st) => [st.id, st.label] as [number, string])} />
          {nearHere.length > 0 && <Text style={s.muted}>{t('list.alsoNear')}: {nearHere.map((x) => x.label).join(', ')}</Text>}
          {current && l.stores.some((st) => st.latitude != null) && (
            <Pressable onPress={() => api.updateList(current.id, { auto_store: !current.auto_store }).then(refresh)} style={[s.row, { minHeight: 44 }]}>
              <Text style={{ flex: 1 }}>{t('list.autoStore')}</Text>
              <Text style={{ color: current.auto_store ? accents.mint : dark.muted, fontWeight: '700' }}>{current.auto_store ? t('common.on') : t('common.off')}</Text>
            </Pressable>
          )}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {l.store && (
              <Button kind="outline" label={t('list.order')} style={{ flex: 1 }}
                onPress={() => { setPickingStore(false); nav.go({ name: 'store', id: l.store!.id }); }} />
            )}
            <Button kind="outline" icon="store" label={t('list.manageStores')} style={{ flex: 1 }}
              onPress={() => { setPickingStore(false); nav.go({ name: 'stores' }); }} />
          </View>
        </Sheet>
      )}
    </View>
  );
}

const label = { color: dark.muted, fontSize: 12, fontWeight: '700' as const, letterSpacing: 1 };

/** Open entries in walking order (no aisle headers) with their aisle colour; bought ones apart, latest first. */
function split(l: ListDetail | undefined) {
  const open: { entry: ListEntry; colour: string; onlyAt: string | null }[] = [];
  const done: ListEntry[] = [];
  const aisleOf = new Map<number, string>();
  for (const g of l?.groups ?? []) {
    const colour = g.only_at ? dark.muted : accents[categoryColour(g.entries[0]?.category ?? g.title)];
    for (const e of g.entries) {
      if (g.aisle_id != null) aisleOf.set(e.id, g.title);
      if (e.done) done.push(e);
      else open.push({ entry: e, colour, onlyAt: g.only_at });
    }
  }
  done.sort((a, b) => b.id - a.id);
  return { open, done, aisleOf };
}

function HeaderButton({ glyph, label: name, onPress }: { glyph: Glyph; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={name}
      style={({ pressed }) => ({ width: 46, height: 46, borderRadius: radii.card, borderWidth: 1, borderColor: dark.lineStrong, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
      <Glyph name={glyph} size={20} color={dark.text} />
    </Pressable>
  );
}

/** Tiles that wrap: 4 on a phone, more in a wide window, all the same width. */
function Grid({ children }: { children: ReactNode }) {
  const [width, setWidth] = useState(0);
  const cols = Math.max(4, Math.floor((width + GAP) / (TILE + GAP)));
  const size = width ? (width - GAP * (cols - 1)) / cols : 0;
  return (
    <View onLayout={(ev) => setWidth(ev.nativeEvent.layout.width)} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
      {!!size && (Array.isArray(children) ? children : [children]).flat().map((c, i) => (
        <View key={(c as { key?: string })?.key ?? i} style={{ width: size, height: size }}>{c}</View>
      ))}
    </View>
  );
}

function EntryTile({ entry: e, colour, sub, badge, hint, onPress, onLongPress }: {
  entry: ListEntry; colour: string; sub?: string; badge?: string; hint?: string; onPress: () => void; onLongPress: () => void;
}) {
  return (
    <TileView tile={{ key: String(e.id), name: e.name, icon: suggestIcon(e.name), colour, sub, badge }} done={e.done}
      onPress={onPress} onLongPress={onLongPress} role="checkbox" checked={e.done} hint={hint} />
  );
}

function TileView({ tile, done, dashed, plus, onPress, onLongPress, role = 'button', checked, hint }: {
  tile: Tile; done?: boolean; dashed?: boolean; plus?: boolean; onPress: () => void; onLongPress?: () => void;
  role?: 'button' | 'checkbox'; checked?: boolean; hint?: string;
}) {
  const fg = done ? dark.faint : dark.text;
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={350} accessibilityRole={role} accessibilityLabel={tile.name}
      accessibilityState={role === 'checkbox' ? { checked } : undefined} accessibilityHint={hint}
      style={({ pressed }) => ({
        flex: 1, borderRadius: radii.card, borderWidth: 1.5, borderStyle: done || dashed ? 'dashed' : 'solid',
        borderColor: done ? dark.line : tile.colour, backgroundColor: done ? 'transparent' : dark.surface,
        alignItems: 'center', justifyContent: 'center', gap: 2, padding: 4, opacity: pressed ? 0.7 : 1,
      })}>
      {plus && (
        <View style={{ position: 'absolute', top: 5, left: 5, width: 18, height: 18, borderRadius: radii.badge, backgroundColor: tile.colour, alignItems: 'center', justifyContent: 'center' }}>
          <Glyph name="plus" size={13} color={dark.ink} stroke={2.6} />
        </View>
      )}
      {!!tile.badge && !done && (
        <View style={{ position: 'absolute', top: 5, right: 5, backgroundColor: accents.butter, borderRadius: radii.badge, paddingHorizontal: 4 }}>
          <Text style={{ color: dark.ink, fontSize: 10, fontWeight: '700' }}>{tile.badge}</Text>
        </View>
      )}
      <Icon name={tile.icon} size={24} color={done ? dark.faint : tile.colour} />
      <Text numberOfLines={2} style={{ color: fg, fontWeight: '600', fontSize: 13, lineHeight: 16, textAlign: 'center', textDecorationLine: done ? 'line-through' : 'none' }}>{tile.name}</Text>
      {!!tile.sub && !done && <Text numberOfLines={1} style={{ color: dark.muted, fontSize: 11 }}>{tile.sub}</Text>}
    </Pressable>
  );
}

/** Adds by name: ticks a bought entry back on, skips one already open, else a new entry. */
function useAdd(list: ListDetail | undefined, listId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: Pick) => {
      // The same thing again: the same product if one was picked, else the same name.
      const same = list?.groups.flatMap((g) => g.entries).find((e) => p.product_id != null
        ? e.product_id === p.product_id
        : e.name.trim().toLowerCase() === p.name.trim().toLowerCase());
      const amount = p.amount != null ? { amount: p.amount, ...(p.unit ? { unit: p.unit } : {}) } : {};
      if (same?.done) return api.updateEntry(same.id, { done: false, ...amount });
      if (same) return p.amount != null ? api.updateEntry(same.id, amount) : same;
      return api.addEntry(listId, { name: p.name.trim(), category: p.category, product_id: p.product_id, ...amount });
    },
    onSuccess: () => qc.invalidateQueries(),
  });
}

/** While typing: catalog matches and things bought before, then what you might need. */
function AddPanel({ list, text, onAdded }: { list: ListDetail | undefined; text: string; onAdded: () => void }) {
  const { t } = useTranslation();
  const q = text.trim();
  const listId = list?.id ?? 0;
  const add = useAdd(list, listId);
  const products = useQuery({ queryKey: ['products', q], queryFn: () => api.products(q), enabled: !!q });
  const overview = useQuery({ queryKey: ['overview'], queryFn: api.overview });
  const entries = list?.groups.flatMap((g) => g.entries) ?? [];
  const openNames = new Set(entries.filter((e) => !e.done).map((e) => e.name.toLowerCase()));
  const openProducts = new Set(entries.filter((e) => !e.done && e.product_id != null).map((e) => e.product_id));
  const colourOf = (category: string) => accents[categoryColour(category)];

  const matches: (Tile & Pick)[] = [];
  if (q) {
    const seen = new Set<string>();
    const lower = q.toLowerCase();
    // Every scanned product is its own tile: two mustards of different brands both show.
    for (const p of products.data ?? []) {
      if (openProducts.has(p.id)) continue;
      seen.add(p.name.toLowerCase());
      matches.push({ key: `p${p.id}`, name: p.name, icon: p.icon ?? suggestIcon(p.name), colour: colourOf(p.category), sub: p.brand || t('list.inCatalog'), category: p.category, product_id: p.id });
    }
    for (const e of entries) {
      const k = e.name.toLowerCase();
      if (!e.done || seen.has(k) || !k.includes(lower)) continue;
      seen.add(k);
      matches.push({ key: `e${e.id}`, name: e.name, icon: suggestIcon(e.name), colour: colourOf(e.category), sub: t('list.boughtBefore'), category: e.category });
    }
    matches.splice(7);
  }

  const might: (Tile & Pick)[] = [];
  const seen = new Set(openNames);
  for (const p of overview.data?.low_stock ?? []) {
    const k = p.name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    might.push({ key: `l${p.id}`, name: p.name, icon: p.icon ?? suggestIcon(p.name), colour: colourOf(p.category), sub: t('list.leftAtHome', { count: p.in_stock }), category: p.category, product_id: p.id });
  }
  for (const st of overview.data?.use_soon ?? []) {
    const k = st.product_name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    const d = st.days_left ?? 0;
    const sub = d <= 0 ? t('list.expiresToday') : d === 1 ? t('list.expiresTomorrow') : t('list.expiresIn', { count: d });
    might.push({ key: `s${st.id}`, name: st.product_name, icon: st.icon ?? suggestIcon(st.product_name), colour: accents.rose, sub, category: st.category, product_id: st.product_id });
  }
  const shown = q ? might.filter((m) => m.name.toLowerCase().includes(q.toLowerCase()) || matches.length < 2).slice(0, 8) : might.slice(0, 12);

  const pick = (p: Pick) => add.mutate(p, { onSuccess: onAdded });
  return (
    <ScrollView contentContainerStyle={[s.content, { paddingBottom: 24 }]} keyboardShouldPersistTaps="handled">
      {!!q && (
        <>
          <Text style={label}>{t('list.matches').toUpperCase()}</Text>
          <Grid>
            {[
              ...matches.map((m) => <TileView key={m.key} tile={m} plus onPress={() => pick(m)} />),
              <TileView key="new" tile={{ key: 'new', name: `“${q}”`, icon: suggestIcon(q), colour: dark.muted, sub: t('list.newItem') }} dashed plus
                onPress={() => pick({ name: q })} />,
            ]}
          </Grid>
        </>
      )}
      {shown.length > 0 && (
        <>
          <Text style={[label, { marginTop: q ? 6 : 0 }]}>{t('list.mightNeed').toUpperCase()}</Text>
          <Grid>{shown.map((m) => <TileView key={m.key} tile={m} dashed plus onPress={() => pick(m)} />)}</Grid>
        </>
      )}
    </ScrollView>
  );
}

/** The add bar at the bottom. Category chips above it decide where a new item is sorted. */
function AddBar({ text, setText, adding, setAdding, list, listId, onScan }: {
  text: string; setText: (v: string) => void; adding: boolean; setAdding: (v: boolean) => void; list: ListDetail | undefined; listId: number; onScan: () => void;
}) {
  const { t } = useTranslation();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories, enabled: adding });
  const [category, setCategory] = useState<string | undefined>();
  const add = useAdd(list, listId);
  const close = () => { setText(''); setCategory(undefined); setAdding(false); input.current?.blur(); };
  const submit = () => {
    const name = text.trim();
    if (!name) return close();
    add.mutate({ ...parseAmount(name), category }, { onSuccess: () => { setText(''); setCategory(undefined); input.current?.focus(); } });
  };
  return (
    <View style={{ paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, gap: 10, borderTopWidth: adding ? 1 : 0, borderColor: dark.line }}>
      {adding && !!text.trim() && !!cats.data?.length && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
          {cats.data.map((c) => {
            const on = c === category;
            return (
              <Pressable key={c} onPress={() => setCategory(on ? undefined : c)} accessibilityRole="radio" accessibilityState={{ selected: on }}
                style={{ height: 36, paddingHorizontal: 14, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: on ? dark.text : dark.surface }}>
                <Text style={{ color: on ? dark.ink : dark.text, fontWeight: '600', fontSize: 14 }}>{c}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, height: 52, paddingHorizontal: 14, borderRadius: radii.card,
        backgroundColor: dark.surface, borderWidth: 1.5, borderColor: adding ? accents.mint : dark.line }}>
        <Glyph name="plus" size={20} color={accents.mint} />
        <TextInput ref={input} value={text} onChangeText={setText} onFocus={() => setAdding(true)} onSubmitEditing={submit} submitBehavior="submit"
          placeholder={t('list.addPlaceholder')} placeholderTextColor={dark.faint} returnKeyType="done" accessibilityLabel={t('list.addPlaceholder')}
          style={{ flex: 1, color: dark.text, fontSize: 17, fontFamily: 'SpaceGrotesk_500Medium', height: '100%', outlineStyle: 'none' } as object} />
        {adding ? (
          <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('list.clearInput')}>
            <Glyph name="close" size={20} color={dark.muted} />
          </Pressable>
        ) : (
          <Pressable onPress={onScan} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('list.checkScan')}>
            <Glyph name="scan" size={22} color={dark.muted} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const productCodes = ['ean13', 'ean8', 'upc_a', 'upc_e'];

type Verdict =
  | { tone: 'mint'; entry: ListEntry }
  | { tone: 'rose'; entry: ListEntry; scanned: Product; wanted: Product | null }
  | { tone: 'butter'; scanned: Product }
  | { tone: 'unknown'; code: string };

/**
 * Close enough to count: "Mustard" on the list and "Mustard medium hot" in the hand share a word.
 * Only used when the entry or the product has no item type.
 */
const sameKind = (a: string, b: string) => {
  const words = (x: string) => x.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length >= 4);
  const y = new Set(words(b));
  return a.trim().toLowerCase() === b.trim().toLowerCase() || words(a).some((w) => y.has(w));
};

/**
 * In the store: scan what you picked up. The right product ticks off its entry; a different one
 * than the list asks for says which one you wanted; something not on the list can go on it.
 */
function CheckSheet({ open, list, onClose }: { open: boolean; list: ListDetail; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [permission, requestPermission] = useCameraPermissions();
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const add = useAdd(list, list.id);
  const camera = Platform.OS !== 'web' && permission?.granted;

  useEffect(() => {
    if (open && Platform.OS !== 'web' && permission && !permission.granted && permission.canAskAgain) requestPermission();
  }, [open, permission, requestPermission]);

  const tick = (e: ListEntry) => api.updateEntry(e.id, { done: true }).then(() => qc.invalidateQueries());

  const check = async (barcode: string) => {
    if (busy.current || verdict) return;
    busy.current = true;
    setError(null);
    try {
      const scanned = await api.byBarcode(barcode);
      const openEntries = list.groups.flatMap((g) => g.entries).filter((e) => !e.done);
      const exact = openEntries.find((e) => e.product_id === scanned.id);
      // Same item: the same item type when both have one, else a guess from the names.
      const kin = (e: ListEntry) => (e.type_id != null && scanned.type_id != null ? e.type_id === scanned.type_id : sameKind(e.name, scanned.name));
      const generic = openEntries.find((e) => e.product_id == null && kin(e));
      const other = openEntries.find((e) => e.product_id != null && kin(e));
      if (exact || generic) {
        const e = (exact ?? generic)!;
        await tick(e);
        setVerdict({ tone: 'mint', entry: e });
      } else if (other) {
        const wanted = await api.product(other.product_id!).catch(() => null);
        setVerdict({ tone: 'rose', entry: other, scanned, wanted });
      } else {
        setVerdict({ tone: 'butter', scanned });
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setVerdict({ tone: 'unknown', code: barcode });
      else setError(e instanceof ApiError ? e.message : t('common.error'));
    } finally {
      busy.current = false;
    }
  };

  const next = () => { setVerdict(null); setCode(''); };
  const close = () => { next(); onClose(); };
  const label = (p: Product | null) => (p ? [p.brand, p.name].filter(Boolean).join(' · ') : '');

  return (
    <Sheet open={open} onClose={close}>
      <Text style={[s.h2, { fontSize: 20 }]}>{t('list.checkTitle')}</Text>
      {!verdict && (camera ? (
        <View style={{ height: 220, borderRadius: radii.card, overflow: 'hidden', backgroundColor: dark.ground }}>
          <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: productCodes as never }}
            onBarcodeScanned={(r: BarcodeScanningResult) => check(r.data.trim())} />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Field value={code} onChange={setCode} placeholder={t('list.checkCode')} keyboard="numeric" autoFocus style={{ flex: 1 }}
            onSubmit={() => code.trim() && check(code.trim())} />
          <Button small label={t('list.check')} disabled={!code.trim()} onPress={() => check(code.trim())} />
        </View>
      ))}
      {!verdict && <Text style={s.muted}>{t('list.checkHint')}</Text>}
      {!!error && <Text style={{ color: accents.rose }}>{error}</Text>}

      {verdict && (
        <View style={{ gap: 6, padding: 14, borderRadius: radii.card, borderWidth: 1.5, backgroundColor: dark.ground,
          borderColor: verdict.tone === 'mint' ? accents.mint : verdict.tone === 'rose' ? accents.rose : accents.butter }}>
          {verdict.tone === 'mint' && (
            <>
              <Text style={{ fontSize: 17, fontWeight: '700', color: accents.mint }}>{t('list.checkRight')}</Text>
              <Text>{t('list.checkTicked', { name: verdict.entry.name })}</Text>
            </>
          )}
          {verdict.tone === 'rose' && (
            <>
              <Text style={{ fontSize: 17, fontWeight: '700', color: accents.rose }}>{t('list.checkWrong')}</Text>
              <Text>{t('list.checkWanted', { wanted: label(verdict.wanted) || verdict.entry.name, scanned: label(verdict.scanned) })}</Text>
            </>
          )}
          {verdict.tone === 'butter' && (
            <>
              <Text style={{ fontSize: 17, fontWeight: '700', color: accents.butter }}>{t('list.checkNotOnList')}</Text>
              <Text>{label(verdict.scanned)}</Text>
            </>
          )}
          {verdict.tone === 'unknown' && (
            <>
              <Text style={{ fontSize: 17, fontWeight: '700', color: accents.butter }}>{t('list.checkUnknown')}</Text>
              <Text style={s.muted}>{verdict.code}</Text>
            </>
          )}
        </View>
      )}
      {verdict && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {verdict.tone === 'rose' && (
            <Button kind="outline" label={t('list.checkAnyway')} style={{ flex: 1 }} onPress={() => { tick(verdict.entry); next(); }} />
          )}
          {verdict.tone === 'butter' && (
            <Button kind="outline" label={t('list.checkAdd')} style={{ flex: 1 }}
              onPress={() => add.mutate({ name: verdict.scanned.name, category: verdict.scanned.category, product_id: verdict.scanned.id }, { onSuccess: (e) => { tick(e); next(); } })} />
          )}
          <Button label={t('list.checkNext')} style={{ flex: 1 }} onPress={next} />
        </View>
      )}
      <Button kind="quiet" label={t('common.done')} onPress={close} />
    </Sheet>
  );
}

const listColours: Colour[] = ['mint', 'butter', 'sky', 'rose', 'lilac', 'aqua'];

/** Tap the list name: switch lists, rename one, or start a new one. */
function ListsSheet({ open, lists, current, onPick, onClose }: {
  open: boolean; lists: ShoppingList[]; current: number | undefined; onPick: (id: number) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [newName, setNewName] = useState<string | null>(null);
  const rename = useMutation({
    mutationFn: (r: { id: number; name: string }) => api.updateList(r.id, { name: r.name }),
    onSuccess: () => { setRenaming(null); qc.invalidateQueries(); },
  });
  const create = useMutation({
    mutationFn: (name: string) => api.createList(name),
    onSuccess: (sl) => { setNewName(null); qc.invalidateQueries(); onPick(sl.id); },
  });
  const done = () => { setRenaming(null); setNewName(null); onClose(); };
  return (
    <Sheet open={open} onClose={done}>
      <Text style={[s.h2, { fontSize: 20 }]}>{t('list.yourLists')}</Text>
      <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 10 }} keyboardShouldPersistTaps="handled">
        {lists.map((li, i) => {
          const c = accents[listColours[i % listColours.length]];
          const on = li.id === current;
          if (renaming?.id === li.id) {
            return (
              <View key={li.id} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <Field value={renaming.name} onChange={(name) => setRenaming({ id: li.id, name })} autoFocus style={{ flex: 1 }}
                  onSubmit={() => renaming.name.trim() && rename.mutate({ id: li.id, name: renaming.name.trim() })} />
                <Button small label={t('common.save')} disabled={!renaming.name.trim()} onPress={() => rename.mutate({ id: li.id, name: renaming.name.trim() })} />
              </View>
            );
          }
          return (
            <Pressable key={li.id} onPress={() => onPick(li.id)} accessibilityRole="radio" accessibilityState={{ selected: on }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 12, borderRadius: radii.card, borderWidth: 1.5,
                borderColor: on ? accents.mint : dark.line, backgroundColor: dark.ground }}>
              <View style={{ width: 48, height: 48, borderRadius: radii.button, backgroundColor: c, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={listIcon(li.name)} size={26} color={dark.ink} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 17, fontWeight: '700' }} numberOfLines={1}>{li.name}</Text>
                <Text style={s.muted}>{li.open_count ? t('list.toBuy', { count: li.open_count }) : t('list.toBuyEmpty')}</Text>
              </View>
              <Pressable onPress={() => setRenaming({ id: li.id, name: li.name })} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('list.rename')}>
                <Glyph name="edit" size={20} color={dark.muted} />
              </Pressable>
            </Pressable>
          );
        })}
        {newName === null ? (
          <Pressable onPress={() => setNewName('')} accessibilityRole="button"
            style={{ height: 60, borderRadius: radii.card, borderWidth: 1.5, borderStyle: 'dashed', borderColor: dark.lineStrong, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Glyph name="plus" size={20} color={accents.mint} />
            <Text style={{ fontSize: 17, fontWeight: '700' }}>{t('list.newList')}</Text>
          </Pressable>
        ) : (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Field value={newName} onChange={setNewName} placeholder={t('list.newListPlaceholder')} autoFocus style={{ flex: 1 }}
              onSubmit={() => newName.trim() && create.mutate(newName.trim())} />
            <Button small label={t('list.add')} disabled={!newName.trim() || create.isPending} onPress={() => create.mutate(newName.trim())} />
          </View>
        )}
      </ScrollView>
      <Text style={s.muted}>{t('list.listsHint')}</Text>
    </Sheet>
  );
}

/** An icon that hints at what the list is for (screw for hardware, shelf for IKEA); a basket otherwise. */
function listIcon(name: string): string {
  const n = name.toLowerCase();
  if (/hardware|baumarkt|werkzeug|jumbo|hornbach/.test(n)) return 'screw';
  if (/ikea|möbel|furniture/.test(n)) return 'shelf';
  if (/pharma|apotheke|drog/.test(n)) return 'pill';
  return 'basket';
}

/**
 * Hold a tile: where it is in the store you are in, what exactly to get, and the rest of its details.
 * Tick it off from here too.
 */
function DetailsSheet({ entry, aisle, store, onToggle, onClose }: {
  entry: ListEntry | null; aisle: string | null; store: Store | null; onToggle: (e: ListEntry) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  // Keyed by entry, so the form starts from the held entry each time.
  const [note, setNote] = useState(entry?.note ?? '');
  const [category, setCategory] = useState(entry?.category ?? 'Other');
  const [onlyAt, setOnlyAt] = useState<number | null>(entry?.chain_id ?? null);
  // How many: starts from the entry, else in the unit the item was last asked in.
  const type = useQuery({ queryKey: ['type', entry?.type_id], queryFn: () => api.itemType(entry!.type_id!), enabled: entry?.type_id != null && entry?.unit == null });
  const [amount, setAmount] = useState<number | null>(entry?.amount ?? null);
  const [pickedUnit, setUnit] = useState<string | null>(entry?.unit ?? null);
  const unit = pickedUnit ?? type.data?.unit ?? 'pcs';
  const amountLabel = useAmountLabel();
  const more = () => setAmount((a) => (a == null ? step[unit] : +(a + step[unit]).toFixed(2)));
  const less = () => setAmount((a) => (a == null || a <= step[unit] ? null : +(a - step[unit]).toFixed(2)));
  const save = useMutation({
    mutationFn: () => api.updateEntry(entry!.id, { note: note.trim(), category, chain_id: onlyAt, amount, unit: amount == null ? null : unit }),
    onSuccess: () => { qc.invalidateQueries(); onClose(); },
  });
  const remove = useMutation({ mutationFn: () => api.deleteEntry(entry!.id), onSuccess: () => { qc.invalidateQueries(); onClose(); } });
  // Any brand again: the entry keeps its item, without the exact product.
  const unlink = useMutation({
    mutationFn: () => api.updateEntry(entry!.id, { product_id: null }),
    onSuccess: () => { qc.invalidateQueries(); onClose(); },
  });
  const product = useQuery({ queryKey: ['product', entry?.product_id], queryFn: () => api.product(entry!.product_id!), enabled: entry?.product_id != null });
  if (!entry) return null;
  const c = accents[categoryColour(category)];
  const p = product.data;
  const where = !store ? t('list.whereNoStore') : aisle ? t('list.whereAisle', { aisle, store: store.label }) : t('list.whereUnplaced', { store: store.label });
  return (
    <Sheet open={!!entry} onClose={onClose}>
      <View style={s.row}>
        <View style={{ width: 56, height: 56, borderRadius: radii.card, borderWidth: 1.5, borderColor: c, backgroundColor: dark.ground, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={product.data?.icon ?? suggestIcon(entry.name)} size={30} color={c} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[s.h2, { fontSize: 20 }]}>{entry.name}</Text>
          <Text style={[s.muted, { color: c }]}>{category}{entry.reason !== 'manual' ? ` · ${t(`list.reason.${entry.reason}`)}` : ''}</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: radii.card, backgroundColor: dark.ground }}>
        <Glyph name="pin" size={20} color={aisle ? accents.mint : dark.muted} />
        <Text style={{ flex: 1, fontSize: 15, fontWeight: '600' }}>{where}</Text>
      </View>
      {p && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: radii.card, backgroundColor: dark.ground }}>
          <Glyph name="check" size={20} color={accents.mint} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '600' }}>{[p.brand, p.name].filter(Boolean).join(' · ')}</Text>
            <Text style={s.muted}>{[t('list.exactProduct'), p.barcode, t('list.leftAtHome', { count: p.in_stock })].filter(Boolean).join(' · ')}</Text>
          </View>
          <Pressable onPress={() => unlink.mutate()} disabled={unlink.isPending} hitSlop={8} accessibilityRole="button">
            <Text style={s.link}>{t('list.anyBrand')}</Text>
          </Pressable>
        </View>
      )}
      <View style={{ gap: 8 }}>
        <Text style={{ color: dark.muted, fontSize: 13 }}>{t('list.howMany')}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Stepper value={amount ?? 0} hideValue onMinus={less} onPlus={more} />
          <Text style={{ fontSize: 20, fontWeight: '700', color: amount == null ? dark.muted : dark.text }}>
            {amount == null ? t('list.some') : amountLabel(amount, unit)}
          </Text>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {units.map((u) => {
            const on = u === unit;
            return (
              <Pressable key={u} onPress={() => { setUnit(u); if (amount != null && u !== unit) setAmount(step[u]); }} accessibilityRole="radio" accessibilityState={{ selected: on }}
                style={{ height: 36, paddingHorizontal: 14, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: on ? dark.text : dark.ground }}>
                <Text style={{ color: on ? dark.ink : dark.text, fontWeight: '600' }}>{t(`list.unit.${u}`)}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      <Field label={t('list.whatExactly')} value={note} onChange={setNote} placeholder={t('list.notePlaceholder')} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Choice label={t('list.category')} value={category} onChange={setCategory} options={(cats.data ?? [entry.category]).map((x) => [x, x] as [string, string])} />
      </ScrollView>
      {!!chains.data?.chains.length && (
        <Choice label={t('list.onlyAtLabel')} value={onlyAt} onChange={setOnlyAt}
          options={[[null, t('list.anyChain')], ...chains.data.chains.map((ch) => [ch.id, ch.name] as [number, string])]} />
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button kind="danger" icon="trash" label={t('common.delete')} style={{ flex: 1 }} onPress={() => remove.mutate()} />
        <Button kind="quiet" label={t('list.saveNote')} style={{ flex: 1 }} disabled={save.isPending} onPress={() => save.mutate()} />
        <Button icon="check" label={entry.done ? t('list.addAgain') : t('list.gotIt')} style={{ flex: 1.3 }}
          onPress={() => { onToggle(entry); onClose(); }} />
      </View>
    </Sheet>
  );
}
