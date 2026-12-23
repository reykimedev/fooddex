import {
  accents, amountStep, ApiError, brand, browseByCategory, type Aisle, categoryColour, categoryLook, type CategoryLook, dark, entryLook, formatPrice, itemIcon, listText, matchLevel, nearbyStores, oneMore, productLook, radii, rankWithLevel, sameEntry, searchProducts, typeLook, suggestIcon, tileFill, type Colour, type ItemType, type ListDetail, type ListEntry, type Product, type ShoppingList, type Store,
  groupItems, groupTag, groupTagNames, LIST_GROUPINGS, type ListGrouping, type Placement, suggestSection,
} from '@fooddex/core';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as Location from 'expo-location';
import { createContext, useContext, useDeferredValue, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, Easing, Keyboard, PanResponder, PixelRatio, Platform, Pressable, RefreshControl, ScrollView, Share, TextInput, View } from 'react-native';
import { api, onWeb } from './api';
import { storage } from './storage';
import { useManualRefresh } from './refresh';
import { CardShortcut } from './CardsScreen';
import { usePullSlide, usePullToClose, usePushToOpen, useSwipe } from './PullToClose';
import { SwipeRow, swipeColours } from './SwipeRow';
import { isSideways } from './swipeRules';
import { packSize } from './StockSheet';
import { useNav } from './nav';
import { Button, Choice, Empty, Field, Glyph, Header, Icon, s, Segmented, Sheet, SheetScroll, Stepper, Text } from './ui';
import { ListTotalLine } from './ListTotalLine';
import { favouriteColour, favouriteIcon, favouriteName } from './Favourites';

/** Tiles are at least this wide: 3 per row on a phone, more in a wide window. */
const LIST_TILE = 128;
/** Tiles in a row nearly touch, so a row reads as one band (as in Bring); only its ends are rounded. */
const GAP = 3;

/** One tile on the list, in matches or in suggestions. */
interface Tile {
  key: string;
  name: string;
  icon: string;
  colour: string;
  sub?: string;
  /** On the list: the amount, in a badge in the top-right corner. */
  corner?: string;
  badge?: string;
}

/** Matches shown while typing: five rows on a phone. */
const MATCHES = 15;

/** One empty array, so a panel waiting for data does not see a new one on every render. */
const NONE: never[] = [];

/** Which corners of a tile are rounded: the ends of its row (set by Grid). */
const Corners = createContext<{ first: boolean; last: boolean }>({ first: true, last: true });

/** The toast after a tile left or joined the list, which Undo reverses. */
interface Toast { entry: ListEntry; did: AddedAs | 'removed' | 'ticked'; before?: ListEntry }
/** What adding did: a new tile, a bought one back on the list, or one more of a tile already there. */
type AddedAs = 'added' | 'reopened' | 'counted';
type OnAdded = (entry: ListEntry, did: AddedAs, before?: ListEntry) => void;

/** How long a toast stays (G3); its bar shows the time left, and a swipe sideways clears it sooner. */
const TOAST_MS = 4000;

/** What tapping a match or suggestion adds. */
interface Pick { name: string; category?: string; product_id?: number; type_id?: number; amount?: number; unit?: string }

/** List units. */
const units = ['pcs', 'pack', 'g', 'kg', 'ml', 'l'] as const;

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

/** The list's grouping, kept while the app is open. */
let lastGrouping: ListGrouping = 'sections';

/** Each list item's main tag, from its item type (by id, else by name), and the main-tag names of any item name. */
function useMainTags(enabled: boolean) {
  const { i18n } = useTranslation();
  const lang = i18n.language;
  const types = useQuery({ queryKey: ['types', ''], queryFn: () => api.types(''), enabled });
  return useMemo(() => {
    const byId = new Map<number, ItemType>();
    const byName = new Map<string, ItemType>();
    for (const x of types.data ?? []) {
      byId.set(x.id, x);
      for (const n of [x.name_en, x.name_de]) if (!byName.has(itemKey(n))) byName.set(itemKey(n), x);
    }
    const typeOf = (e: { type_id?: number | null; name: string }) => (e.type_id != null ? byId.get(e.type_id) : undefined) ?? byName.get(itemKey(e.name));
    return {
      ready: !!types.data,
      tagOf: (e: ListEntry) => groupTag(typeOf(e), lang),
      namesOf: (e: ListEntry) => groupTagNames(typeOf(e)),
      namesOfItem: (item: string) => groupTagNames(byName.get(itemKey(item))),
    };
  }, [types.data, lang]);
}

/**
 * A section suggested from the item's main tag, for a store that has not placed the item itself: one named
 * after the tag, else where its other items with that tag are. Shown until confirmed or moved elsewhere.
 */
function useSuggestedSection(entry: ListEntry | null, current: string | null, store: Store | null) {
  const detail = useQuery({ queryKey: ['store', store?.id], queryFn: () => api.store(store!.id), enabled: !!store && !!entry });
  const tags = useMainTags(!!store && !!entry);
  if (!entry || !store || !detail.data || !tags.ready) return null;
  const placements: Placement[] = [...detail.data.placements, ...detail.data.chain_placements];
  const key = itemKey(entry.name);
  if (placements.some((p) => itemKey(p.item) === key)) return null; // the store has its own spot for it
  const found = suggestSection(tags.namesOf(entry), detail.data.aisles, placements, tags.namesOfItem, entry.name);
  // With a section already, only one named after the tag is worth moving to.
  if (!found || found.section.name === current || (current && found.why !== 'name')) return null;
  return found;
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
  const closeAdding = () => { setText(''); setAdding(false); Keyboard.dismiss(); };
  const [checking, setChecking] = useState(false);
  // Sort mode: change the walking order right on the list, saved for the store being shopped.
  const [sorting, setSorting] = useState(false);
  const [moving, setMoving] = useState<ListEntry | null>(null);
  const [aisleEdit, setAisleEdit] = useState<Aisle | 'new' | null>(null);
  // Flat in the store's section order, or under headings by main tag or category.
  const [grouping, setGroupingState] = useState<ListGrouping>(lastGrouping);
  const setGrouping = (g: ListGrouping) => { lastGrouping = g; setGroupingState(g); };
  const mainTags = useMainTags(grouping === 'tag');
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories, enabled: grouping === 'category' });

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

  // After a change: reload. Pull down gives up waiting after a few seconds when the server is down.
  const refresh = () => qc.invalidateQueries();
  const pull = useManualRefresh();
  // A push up past the end of the list opens the search; pull to refresh at the top stays.
  const push = usePushToOpen(() => setAdding(true));
  // Ticking one off says so, with Undo (G3); putting one back is its own undo.
  const toggle = useMutation({
    mutationFn: (e: ListEntry) => api.updateEntry(e.id, { done: !e.done }),
    onSuccess: (e) => { if (e.done) setToast({ entry: e, did: 'ticked' }); refresh(); },
  });
  const clear = useMutation({ mutationFn: () => api.clearDone(listId!), onSuccess: refresh });
  // X on a tile: off the list without buying it, so it doesn't count as bought. Added from the search:
  // on the list at once (#243). Either way the toast can undo it.
  const [toast, setToast] = useState<Toast | null>(null);
  const remove = useMutation({
    mutationFn: (e: ListEntry) => api.deleteEntry(e.id).then(() => e),
    onSuccess: (e) => { setToast({ entry: e, did: 'removed' }); refresh(); },
  });
  const undo = useMutation({
    mutationFn: ({ entry: e, did, before }: Toast) => did === 'removed'
      ? api.addEntry(e.list_id, {
        name: e.name, note: e.note, category: e.category, product_id: e.product_id ?? undefined, type_id: e.type_id ?? undefined,
        chain_id: e.chain_id, amount: e.amount, unit: e.unit, form: e.form, labels: e.labels,
      })
      : did === 'reopened' ? api.updateEntry(e.id, { done: true })
        : did === 'counted' ? api.updateEntry(e.id, { amount: before?.amount ?? null, unit: before?.unit ?? null })
        : did === 'ticked' ? api.updateEntry(e.id, { done: false }) : api.deleteEntry(e.id),
    onSuccess: () => { setToast(null); refresh(); },
  });
  const added: OnAdded = (entry, did, before) => setToast({ entry, did, before });
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);
  // Just added: outlined on the list for a moment, so you see where it went.
  const freshId = toast && toast.did !== 'removed' && toast.did !== 'ticked' ? toast.entry.id : null;
  const l = list.data;
  // Products (for brands), items and categories: without a store each tile shows its own item's colour.
  const catalog = useQuery({ queryKey: ['products', ''], queryFn: () => api.products('') });
  const allTypes = useQuery({ queryKey: ['types', ''], queryFn: () => api.types('') });
  const categories = useQuery({ queryKey: ['categoryRows'], queryFn: () => api.categoryRows() });
  const { open, away, done, aisleOf } = useMemo(() => split(l, categories.data ?? []), [l, categories.data]);
  const amountLabel = useAmountLabel();
  const brandOf = (e: ListEntry) => catalog.data?.find((p) => p.id === e.product_id)?.brand ?? undefined;
  const look = (e: ListEntry) => entryLook(e, { products: catalog.data, types: allTypes.data, categories: categories.data });

  const subtitle = l
    ? [l.open_count ? t('list.toBuy', { count: l.open_count }) : t('list.toBuyEmpty'),
      ...(away.length ? [t('list.here', { count: open.length })] : []),
      l.store ? `${l.store.label}, ${t('list.sortedByAisle')}` : t('list.sortedByCategory')].join(' · ')
    : '';

  const tiles = (items: typeof open) => (
    <Grid>
      {items.map(({ entry: e, colour, onlyAt }) => (
        <TileSwipe key={e.id} onDetails={() => setEditing(e)} onRemove={() => remove.mutate(e)}>
          <EntryTile entry={e} icon={look(e).icon} colour={l?.store || onlyAt ? colour : accents[look(e).colour]} corner={[amountLabel(e.amount, e.unit), packSize(e)].filter(Boolean).join(' · ') || undefined}
            sub={e.note || brandOf(e) || (onlyAt ? t('list.onlyAtShort', { chain: onlyAt }) : '') || undefined}
            badge={e.reason === 'used_up' ? '0' : e.reason === 'restock' ? 'min' : undefined}
            hint={t('list.longPress')} fresh={e.id === freshId} onPress={() => toggle.mutate(e)} onLongPress={() => setEditing(e)} onRemove={() => remove.mutate(e)} />
        </TileSwipe>
      ))}
    </Grid>
  );
  // Under headings, each group keeps the store's walking order.
  const order = new Map((cats.data ?? []).map((c, i) => [c, i]));
  const openGrid = grouping === 'sections' ? tiles(open) : (
    <View style={{ gap: 12 }}>
      {groupItems(open, (o) => (grouping === 'tag' ? mainTags.tagOf(o.entry) : o.entry.category), grouping === 'tag' ? t('list.noTag') : 'Other', order)
        .map((g) => (
          <View key={g.title} style={{ gap: 8 }}>
            <Text style={label} accessibilityRole="header">{`${g.title} · ${g.items.length}`.toUpperCase()}</Text>
            {tiles(g.items)}
          </View>
        ))}
    </View>
  );
  // Not here (#251): one section under the list, folded to a line with Hide; remembered per list on this device.
  const awayText = (a: Away) => (a.why === 'elsewhere' ? a.where : t(`list.away.${a.why}`));
  const notHere = l && away.length > 0 && (
    <NotHere listId={l.id} count={away.length} names={away.map((a) => a.entry.name).join(', ')}>
      <Grid>
        {away.map(({ entry: e, away: a }) => (
          <TileSwipe key={e.id} onDetails={() => setEditing(e)} onRemove={() => remove.mutate(e)}>
            <EntryTile entry={e} icon={look(e).icon} colour={dark.muted} dim
              corner={awayText(a)} sub={[amountLabel(e.amount, e.unit), e.note || brandOf(e)].filter(Boolean).join(' · ') || undefined}
              hint={t('list.longPress')} onPress={() => toggle.mutate(e)} onLongPress={() => setEditing(e)} onRemove={() => remove.mutate(e)} />
          </TileSwipe>
        ))}
      </Grid>
    </NotHere>
  );
  const groupChoice = (
    <Choice label={t('list.groupBy')} value={grouping} onChange={setGrouping}
      options={LIST_GROUPINGS.map((g) => [g, t(`list.group.${g}`)] as [ListGrouping, string])} />
  );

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
          {/* Back at the top next to the list name, green while a store is picked. */}
          <HeaderButton glyph="store" label={t('list.store')} on={!!l?.store} onPress={() => setPickingStore(true)} />
          <HeaderButton glyph="user" label={t('list.account')} onPress={() => nav.tab('account')} />
        </View>
      </Header>

      {sorting && l?.store ? (
        <SortPanel list={l} store={l.store} onMove={setMoving} onEditAisle={setAisleEdit} onDone={() => setSorting(false)} />
      ) : adding ? (
        // Adding opens below the top of the list, so what is on it stays in sight (#243).
        // The sheet hugs what it shows, up to two thirds; the list gets the rest of the space.
        <View style={{ flex: 1, justifyContent: 'flex-end' }}>
          {l && open.length > 0 && <ListPeek onClose={closeAdding}>{openGrid}</ListPeek>}
          <AddPanel list={l} text={text} onAdded={added} onClearText={() => setText('')} onEdit={setEditing} onClose={closeAdding} products={catalog.data ?? NONE} types={allTypes.data ?? NONE}
            categories={categories.data ?? NONE} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={[s.content, { paddingBottom: 24 }]} {...push}
          refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.refresh} tintColor={accents.mint} />}>
          {l?.store && <CardShortcut chainId={l.store.chain_id} />}
          {l && open.length > 0 && openGrid}
          {l && open.length > 0 && grouping === 'sections' && (
            <Text style={s.muted}>{l.store ? t('list.aisleOrder', { store: l.store.label }) : t('list.categoryOrder')}</Text>
          )}
          {notHere}
          {l && open.length > 1 && groupChoice}
          {l && open.length > 0 && <ListTotalLine listId={l.id} storeId={l.store?.id} />}
          {l && open.length > 0 && <ShareList list={l} line={(e) => [e.name, amountLabel(e.amount, e.unit), e.note].filter(Boolean).join(', ')} />}
          {l?.store && <StoreMatches list={l} store={l.store} categories={categories.data ?? []} />}
          {l && open.length === 0 && away.length === 0 && <Empty>{t('list.empty')}</Empty>}
          <FavouriteTiles list={l} />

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
                  <EntryTile key={e.id} entry={e} icon={look(e).icon} colour={dark.lineStrong} onPress={() => toggle.mutate(e)} onLongPress={() => setEditing(e)} />
                ))}
              </Grid>
            </View>
          )}
        </ScrollView>
      )}

      {listId && !sorting && (
        <AddBar text={text} setText={setText} adding={adding} setAdding={setAdding} listId={listId} onAdded={added} onScan={() => setChecking(true)} />
      )}

      {toast && <ToastBar toast={toast} busy={undo.isPending} onUndo={() => undo.mutate(toast)} onClose={() => setToast(null)} />}

      <DetailsSheet key={editing?.id ?? 0} entry={editing} aisle={editing ? aisleOf.get(editing.id) ?? null : null} store={l?.store ?? null}
        onRemove={(e) => remove.mutate(e)} onClose={() => setEditing(null)} onMove={(e) => { setEditing(null); setMoving(e); }} />
      {l && <CheckSheet open={checking} list={l} onClose={() => setChecking(false)} />}
      <ListsSheet open={switching} lists={lists.data ?? []} current={listId}
        onPick={(id) => { setPicked(id); setStoreId(undefined); setSwitching(false); }} onClose={() => setSwitching(false)} />
      {l && current && (
        <StoreSheet open={pickingStore} list={l} auto={current.auto_store} nearHere={nearHere} onClose={() => setPickingStore(false)}
          onPick={(id) => { setStoreId(id); setPickingStore(false); }}
          onSort={() => { setPickingStore(false); setSorting(true); }} />
      )}
      {l && l.store && <MoveSheet key={moving?.id ?? 0} entry={moving} current={moving ? aisleOf.get(moving.id) ?? null : null} store={l.store} onClose={() => setMoving(null)} />}
      {l && l.store && <AisleSheet key={aisleEdit === 'new' ? 'new' : aisleEdit?.id ?? 0} aisle={aisleEdit} store={l.store} onClose={() => setAisleEdit(null)} />}
    </View>
  );
}

/**
 * The toast after a tile left or joined the list, or was ticked off (G3). It sits above the add bar, hides
 * after TOAST_MS with a bar showing the time left, and a swipe sideways clears it at once.
 */
function ToastBar({ toast, busy, onUndo, onClose }: { toast: Toast; busy: boolean; onUndo: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const amountLabel = useAmountLabel();
  const [x] = useState(() => new Animated.Value(0));
  const [left] = useState(() => new Animated.Value(1));
  const native = Platform.OS !== 'web';
  // A new toast starts its time again.
  useEffect(() => {
    x.setValue(0);
    left.setValue(1);
    const run = Animated.timing(left, { toValue: 0, duration: TOAST_MS, easing: Easing.linear, useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [toast, x, left]);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  // eslint-disable-next-line react-hooks/refs -- the handlers read the ref only during a gesture, never while rendering
  const [pan] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => isSideways(g.dx, g.dy, 8),
    onPanResponderMove: (_e, g) => x.setValue(g.dx),
    onPanResponderRelease: (_e, g) => {
      if (Math.abs(g.dx) > 60) Animated.timing(x, { toValue: Math.sign(g.dx) * 600, duration: 140, useNativeDriver: native }).start(() => closeRef.current());
      else Animated.spring(x, { toValue: 0, useNativeDriver: native, bounciness: 4 }).start();
    },
    onPanResponderTerminate: () => Animated.spring(x, { toValue: 0, useNativeDriver: native }).start(),
  }));
  const text = { removed: 'list.removed', added: 'list.added', reopened: 'list.added', counted: 'list.counted', ticked: 'list.tickedOff' }[toast.did];
  return (
    <Animated.View {...pan.panHandlers} accessibilityLiveRegion="polite"
      style={{ position: 'absolute', left: 16, right: 16, bottom: 96, flexDirection: 'row', alignItems: 'center', gap: 10, overflow: 'hidden',
        paddingVertical: 10, paddingHorizontal: 14, borderRadius: radii.card, backgroundColor: dark.text,
        opacity: x.interpolate({ inputRange: [-240, 0, 240], outputRange: [0.3, 1, 0.3], extrapolate: 'clamp' }), transform: [{ translateX: x }] }}>
      <Glyph name={toast.did === 'removed' ? 'trash' : 'check'} size={18} color={dark.ink} />
      <Text style={{ flex: 1, color: dark.ink, fontWeight: '600' }} numberOfLines={1}>{t(text, { name: toast.entry.name, amount: amountLabel(toast.entry.amount, toast.entry.unit) })}</Text>
      <Pressable onPress={onUndo} disabled={busy} hitSlop={8} accessibilityRole="button">
        <Text style={{ color: brand.green, fontWeight: '700' }}>{t('list.undo')}</Text>
      </Pressable>
      <Animated.View style={{ position: 'absolute', left: 0, bottom: 0, height: 3, backgroundColor: brand.green,
        width: left.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }} />
    </Animated.View>
  );
}

const label = { color: dark.muted, fontSize: 12, fontWeight: '700' as const, letterSpacing: 1 };

/** Why an entry is in the Not here section: the other places that sell it, never at this branch, or out today. */
type Away = { why: 'elsewhere'; where: string } | { why: 'never_here' | 'out_today' };

/**
 * Open entries in walking order (no aisle headers) with their aisle colour; bought ones apart, latest first.
 * Those the store doesn't sell go to `away`, for the Not here section under the list (#251).
 */
function split(l: ListDetail | undefined, categories: readonly CategoryLook[]) {
  const open: { entry: ListEntry; colour: string; onlyAt: string | null }[] = [];
  const away: { entry: ListEntry; away: Away }[] = [];
  const done: ListEntry[] = [];
  const aisleOf = new Map<number, string>();
  for (const g of l?.groups ?? []) {
    const colour = g.only_at ? dark.muted : accents[categoryLook(categories, g.entries[0]?.category ?? g.title)];
    const why: Away | null = g.away === 'elsewhere' || (!g.away && g.only_at)
      ? { why: 'elsewhere', where: g.where.length ? g.where.join(', ') : g.only_at ?? g.title }
      : g.away ? { why: g.away } : null;
    for (const e of g.entries) {
      if (g.aisle_id != null) aisleOf.set(e.id, g.title);
      if (e.done) done.push(e);
      else if (why) away.push({ entry: e, away: why });
      else open.push({ entry: e, colour, onlyAt: g.only_at });
    }
  }
  done.sort((a, b) => b.id - a.id);
  return { open, away, done, aisleOf };
}

/** Folded Not here sections, by list id, remembered on this device. */
const FOLDED_KEY = 'fooddex.list.notHereFolded';

/** The Not here section (#251): a header with Hide, or one line with the names that opens it again. */
function NotHere({ listId, count, names, children }: { listId: number; count: number; names: string; children: ReactNode }) {
  const { t } = useTranslation();
  const [folded, setFolded] = useState<number[]>([]);
  useEffect(() => {
    storage.get(FOLDED_KEY).then((v) => { if (v?.startsWith('[')) setFolded(JSON.parse(v) as number[]); }).catch(() => {});
  }, []);
  const isFolded = folded.includes(listId);
  const fold = () => {
    const n = isFolded ? folded.filter((id) => id !== listId) : [...folded, listId];
    setFolded(n);
    storage.set(FOLDED_KEY, JSON.stringify(n)).catch(() => {});
  };
  if (isFolded) {
    return (
      <Pressable onPress={fold} accessibilityRole="button" accessibilityLabel={`${t('list.notHere')}, ${count}`} accessibilityHint={t('list.notHereShow')}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 12, borderRadius: radii.card,
          backgroundColor: dark.surface, opacity: pressed ? 0.7 : 1 })}>
        <Glyph name="store" size={16} color={dark.muted} />
        <Text style={{ fontWeight: '600' }}>{t('list.notHere')}</Text>
        <Text style={[s.muted, { flex: 1 }]} numberOfLines={1}>{names}</Text>
        <Text style={s.muted}>{count}</Text>
        <Glyph name="down" size={16} color={dark.muted} />
      </Pressable>
    );
  }
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Glyph name="store" size={14} color={dark.muted} />
        <Text style={[label, { flex: 1 }]} accessibilityRole="header">{`${t('list.notHere')} · ${count}`.toUpperCase()}</Text>
        <Pressable onPress={fold} hitSlop={10} accessibilityRole="button" accessibilityHint={t('list.notHereHideHint')}>
          <Text style={s.link}>{t('list.notHereHide')}</Text>
        </Pressable>
      </View>
      {children}
    </View>
  );
}

function HeaderButton({ glyph, label: name, onPress, on }: { glyph: Glyph; label: string; onPress: () => void; on?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={name}
      style={({ pressed }) => ({ width: 46, height: 46, borderRadius: radii.card, borderWidth: 1, borderColor: dark.lineStrong, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
      <Glyph name={glyph} size={20} color={on ? accents.mint : dark.text} />
    </Pressable>
  );
}

/**
 * Tiles that wrap: 3 on a phone, more in a wide window, all the same width and a little wider than tall.
 * A tile grows taller when its name needs more lines, and its row keeps one height.
 */
function Grid({ children }: { children: ReactNode }) {
  const [width, setWidth] = useState(0);
  const cols = Math.max(3, Math.floor((width + GAP) / (LIST_TILE + GAP)));
  // Rounded down to whole screen pixels: a row of tiles that comes out a fraction wider than the
  // grid (it depends on the phone's width and pixel density) wraps its last tile onto a new row (#286).
  // The tile at the end of a full row takes up the pixel or so that is left over.
  const ratio = PixelRatio.get();
  const size = width ? Math.floor(((width - GAP * (cols - 1)) / cols) * ratio - 0.01) / ratio : 0;
  const items = (Array.isArray(children) ? children : [children]).flat();
  return (
    <View onLayout={(ev) => setWidth(ev.nativeEvent.layout.width)} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
      {!!size && items.map((c, i) => (
        <View key={(c as { key?: string })?.key ?? i} style={{ width: size, minHeight: Math.round(size * 0.85), flexGrow: i % cols === cols - 1 ? 1 : 0 }}>
          <Corners.Provider value={{ first: i % cols === 0, last: i % cols === cols - 1 || i === items.length - 1 }}>{c}</Corners.Provider>
        </View>
      ))}
    </View>
  );
}

/**
 * A tile on the list that swipes (G1, G2): left opens its details, right takes it off the list (with
 * Undo). Narrow tiles act after a short swipe, inside their own slot. Phone only; the browser has the
 * edit and remove buttons on the tile.
 */
function TileSwipe({ onDetails, onRemove, children }: { onDetails: () => void; onRemove: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const { first, last } = useContext(Corners);
  const r = radii.card;
  return (
    <SwipeRow arm={44} style={{ flexGrow: 1, borderTopLeftRadius: first ? r : 0, borderBottomLeftRadius: first ? r : 0, borderTopRightRadius: last ? r : 0, borderBottomRightRadius: last ? r : 0 }}
      left={{ label: t('list.swipeDetails'), glyph: 'list', colour: accents.sky, run: onDetails }}
      right={{ label: t('list.swipeRemove'), glyph: 'close', colour: swipeColours.remove, run: onRemove }}>
      {children}
    </SwipeRow>
  );
}

function EntryTile({ entry: e, icon, colour, sub, corner, badge, hint, fresh, dim, onPress, onLongPress, onRemove }: {
  entry: ListEntry; icon: string; colour: string; sub?: string; corner?: string; badge?: string; hint?: string; fresh?: boolean;
  /** Not sold at this store: greyed, in the Not here section. */
  dim?: boolean; onPress: () => void; onLongPress: () => void; onRemove?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <TileView tile={{ key: String(e.id), name: e.name, icon, colour, sub, corner, badge }} done={e.done} fresh={fresh} dim={dim} filled={!dim}
      onPress={onPress} onLongPress={onLongPress} onRemove={onRemove} removeLabel={t('list.removeItem', { name: e.name })} editLabel={t('list.editItem', { name: e.name })}
      role="checkbox" checked={e.done} hint={hint} wrap />
  );
}

function TileView({ tile, done, dashed, plus, onList, fresh, dim, filled, onPress, onLongPress, onRemove, removeLabel, editLabel, role = 'button', checked, hint, wrap }: {
  tile: Tile; done?: boolean; dashed?: boolean; plus?: boolean; onList?: boolean; fresh?: boolean; dim?: boolean; onPress: () => void; onLongPress?: () => void;
  onRemove?: () => void; removeLabel?: string; editLabel?: string; role?: 'button' | 'checkbox'; checked?: boolean; hint?: string;
  /** A tile on the list: the whole name on as many lines as it needs. */
  wrap?: boolean;
  /** Still to buy: the whole tile in its section colour, with a deep shade of it for the icon. */
  filled?: boolean;
}) {
  const { first, last } = useContext(Corners);
  const fill = filled && !done && !dashed ? tileFill(tile.colour) : null;
  const fg = done ? dark.faint : fill ? fill.text : dark.text;
  const glyph = fill ? `${fill.text}8C` : dark.muted;
  // In a browser, holding is hard with a mouse and impossible with a keyboard (#105): a right-click
  // does the same, and a small edit button is there to click or tab to.
  const rightClick = onLongPress && Platform.OS === 'web'
    ? { onContextMenu: (ev: { preventDefault: () => void }) => { ev.preventDefault(); onLongPress(); } } : {};
  const editButton = !!onLongPress && !!editLabel && !done && Platform.OS === 'web';
  const r = radii.card;
  // The amount ("2", "500 g") sits in a badge in the top-right corner; a note goes on a line under the name.
  const corner = !done && tile.corner;
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={350} accessibilityRole={role} accessibilityLabel={tile.name} {...rightClick}
      accessibilityState={role === 'checkbox' ? { checked } : undefined} accessibilityHint={hint}
      style={({ pressed }) => ({
        flexGrow: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', gap: 3,
        // A strip at the top is kept free for the badges, so they never cover the icon.
        paddingTop: 26, paddingBottom: 12, paddingHorizontal: 5,
        borderTopLeftRadius: first ? r : 0, borderBottomLeftRadius: first ? r : 0, borderTopRightRadius: last ? r : 0, borderBottomRightRadius: last ? r : 0,
        // Filled, with the section colour in the icon and a line along the bottom. Bought: an outline only.
        // To buy: the whole tile in the section colour instead.
        backgroundColor: done || dashed ? 'transparent' : fill ? fill.fill : dark.surface,
        borderWidth: fresh ? 1.5 : done || dashed ? 1 : 0, borderStyle: done || dashed ? 'dashed' : 'solid',
        borderColor: fresh ? (fill ? dark.text : accents.mint) : dark.lineStrong,
        opacity: pressed ? 0.7 : onList ? 0.5 : dim ? 0.6 : 1,
      })}>
      {(plus || onList) && (
        <View style={{ position: 'absolute', top: 5, left: 5, width: 18, height: 18, borderRadius: radii.badge, alignItems: 'center', justifyContent: 'center',
          backgroundColor: onList ? 'transparent' : tile.colour, borderWidth: onList ? 1.5 : 0, borderColor: tile.colour }}>
          <Glyph name={onList ? 'check' : 'plus'} size={13} color={onList ? tile.colour : dark.ink} stroke={2.6} />
        </View>
      )}
      {onRemove && !done && (
        <Pressable onPress={onRemove} hitSlop={8} accessibilityRole="button" accessibilityLabel={removeLabel}
          style={{ position: 'absolute', top: 2, left: 2, width: 22, height: 22, borderRadius: radii.badge, alignItems: 'center', justifyContent: 'center' }}>
          <Glyph name="close" size={14} color={glyph} />
        </Pressable>
      )}
      {editButton && (
        <Pressable onPress={onLongPress} hitSlop={6} accessibilityRole="button" accessibilityLabel={editLabel}
          style={({ pressed }) => ({ position: 'absolute', top: 2, right: 2, width: 22, height: 22, borderRadius: radii.badge,
            alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? dark.line : 'transparent' })}>
          <Glyph name="edit" size={13} color={glyph} />
        </Pressable>
      )}
      {(!!tile.badge || !!corner) && !done && (
        <View style={{ position: 'absolute', top: 4, right: editButton ? 26 : 4, left: onRemove || plus || onList ? 26 : 4, flexDirection: 'row', justifyContent: 'flex-end', gap: 3 }}>
          {!!tile.badge && (
            <View style={{ backgroundColor: accents.butter, borderRadius: radii.badge, paddingHorizontal: 4, justifyContent: 'center' }}>
              <Text style={{ color: dark.ink, fontSize: 10, fontWeight: '700' }}>{tile.badge}</Text>
            </View>
          )}
          {!!corner && (
            <View style={{ flexShrink: 1, backgroundColor: dark.ground, borderRadius: radii.badge, paddingHorizontal: 5, paddingVertical: 1 }}>
              <Text numberOfLines={1} style={{ color: fill && tile.colour !== accents.green ? tile.colour : dark.text, fontSize: 10, fontWeight: '600' }}>{corner}</Text>
            </View>
          )}
        </View>
      )}
      <Icon name={tile.icon} size={36} color={done ? dark.faint : fill ? fill.icon : tile.colour} />
      <Text numberOfLines={wrap ? undefined : 2} style={{ color: fg, fontWeight: '600', fontSize: 12, lineHeight: 15, textAlign: 'center', textDecorationLine: done ? 'line-through' : 'none' }}>{tile.name}</Text>
      {!!tile.sub && !done && <Text numberOfLines={1} style={{ color: fill ? fill.text : dark.muted, opacity: fill ? 0.75 : 1, fontSize: 11, textAlign: 'center' }}>{tile.sub}</Text>}
      {!done && !dashed && !fill && <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: tile.colour }} />}
    </Pressable>
  );
}

/**
 * Adds to the list: ticks a bought entry back on, counts up one already there, else a new entry. A new name
 * becomes the household's own item first, so a category set on it later is the item's, also offline.
 * One at a time and against the list as it is now, so two quick taps make two.
 */
function useAdd(listId: number) {
  const qc = useQueryClient();
  return useMutation({
    scope: { id: `list-add-${listId}` },
    mutationFn: async (p: Pick): Promise<{ entry: ListEntry; did: AddedAs; before?: ListEntry }> => {
      const [list, types] = await Promise.all([api.list(listId), qc.ensureQueryData({ queryKey: ['types', ''], queryFn: () => api.types('') })]);
      const name = p.name.trim();
      const type = p.product_id != null ? undefined
        : types.find((x) => (p.type_id != null ? x.id === p.type_id : itemKey(x.name_en) === itemKey(name) || itemKey(x.name_de) === itemKey(name)));
      const wanted = { ...p, name, type_id: p.type_id ?? type?.id };
      const before = sameEntry(list.groups.flatMap((g) => g.entries), wanted);
      if (before && !before.done) return { entry: await api.updateEntry(before.id, oneMore(before, p, type?.unit)), did: 'counted', before };
      const amount = p.amount != null ? { amount: p.amount, ...(p.unit ? { unit: p.unit } : {}) } : {};
      const category = p.category ?? type?.category;
      if (before) return { entry: await api.updateEntry(before.id, { done: false, ...(category ? { category } : {}), ...amount }), did: 'reopened', before };
      // Refused when a hidden item has the name; the entry then finds that one by itself.
      const made = p.product_id == null && !wanted.type_id ? await api.createType({ name_de: name, name_en: name }).catch(() => null) : null;
      if (made) qc.setQueryData<ItemType[]>(['types', ''], (old) => old && !old.some((x) => x.id === made.id) ? [...old, made] : old);
      return {
        entry: await api.addEntry(listId, { name, category: category ?? made?.category, product_id: p.product_id, type_id: wanted.type_id ?? made?.id, ...amount }),
        did: 'added',
      };
    },
    // Not waited for: a tap's own follow-up (toast, empty field) shouldn't wait for every screen to reload.
    onSuccess: () => { void qc.invalidateQueries(); },
  });
}

/**
 * Adding, as a sheet over the lower part of the screen (#243), with the top of the list in sight above it
 * (ListPeek). An empty field shows only what you might need; typing shows catalog matches and things
 * bought before, then the matching catalog by category in collapsed rows (as in Bring).
 */
function AddPanel({ list, text, onAdded, onClearText, onEdit, onClose, products: catalog, types, categories }: {
  list: ListDetail | undefined; text: string; onAdded: OnAdded; onClearText: () => void; onEdit: (e: ListEntry) => void; onClose: () => void; products: Product[]; types: ItemType[]; categories: CategoryLook[];
}) {
  const { t, i18n } = useTranslation();
  // Opening draws an empty panel first and fills it right after, so the keyboard comes up at once
  // instead of waiting for the whole panel (#188). Typing works the same way: the letters show at once,
  // the matches follow as soon as they are ready.
  const ready = useDeferredValue(true, false);
  const q = useDeferredValue(text.trim());
  const listId = list?.id ?? 0;
  const amountLabel = useAmountLabel();
  const add = useAdd(listId);
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  // A pull down from the top slides the panel away and closes adding; further down it scrolls as usual.
  const pull = usePullSlide(onClose);
  // The household's products are loaded already: matched here, they show at once. The phone has all of
  // them (#257); only the web's list from the server stops at 1000, so there a search asks the server
  // and keeps the last answer on screen while it does.
  const capped = onWeb && catalog.length >= 1000;
  const searched = useQuery({ queryKey: ['products', q], queryFn: () => api.products(q), enabled: !!q && capped, placeholderData: keepPreviousData });
  const found = useMemo(() => (capped ? searched.data ?? [] : searchProducts(catalog, q)), [capped, searched.data, catalog, q]);
  const overview = useQuery({ queryKey: ['overview'], queryFn: api.overview });
  // From the phone's copy, so offline too (#256).
  const again = useQuery({ queryKey: ['history', 'buy-again'], queryFn: api.buyAgain, retry: false });
  const entries = list?.groups.flatMap((g) => g.entries) ?? [];
  const openLower = new Set(entries.filter((e) => !e.done).map((e) => e.name.toLowerCase()));
  const openProducts = new Set(entries.filter((e) => !e.done && e.product_id != null).map((e) => e.product_id));
  const openTypes = new Set(entries.filter((e) => !e.done && e.type_id != null).map((e) => e.type_id));
  const colourOf = (category: string) => accents[categoryLook(categories, category)];
  const de = i18n.language.startsWith('de');
  const nameOf = (ty: ItemType) => (de ? ty.name_de : ty.name_en) || ty.name_de;

  // Matches already on the list stay, with a tick: what you just added doesn't vanish from under your finger.
  const matches: (Tile & Pick & { have?: boolean })[] = [];
  if (q) {
    const seen = new Set<string>();
    const lower = q.toLowerCase();
    // Items and products in one order, best match first (a name in either language counting, #254):
    // "beans" puts Beans, then its products, then names that start with it. Items lead at the same level.
    // Every scanned product is its own tile: two mustards of different brands both show.
    // Doubled so an item comes before a product at the same level; a server answer it can't place goes last.
    // What is at home or starred comes right after an exact name (#297): the starter catalog's many
    // "... milk" items would otherwise push the household's own Whole milk past the last tile.
    const productLevel = (p: Product) => matchLevel(productLook({ name: p.name, brand: p.brand, type_name_de: p.type_name_de, type_name_en: p.type_name_en }), q) ?? 6;
    const ours = (level: number, x: { favourite?: boolean; in_stock?: number }) => level <= 3 && (!!x.favourite || (x.in_stock ?? 0) > 0);
    const tier = (level: number, x: { favourite?: boolean; in_stock?: number }) => (level === 0 ? 0 : ours(level, x) ? 1 : 2);
    const ranked: ({ tier: number; level: number; p: Product } | { tier: number; level: number; ty: ItemType })[] = [
      ...found.map((p) => { const level = productLevel(p); return { p, tier: tier(level, p), level: level * 2 + 1 }; }),
      ...rankWithLevel(types, q, (ty) => typeLook(ty, nameOf(ty))).map(({ row, level }) => ({ ty: row, tier: tier(level, row), level: level * 2 })),
    ].sort((a, b) => a.tier - b.tier || a.level - b.level);
    // A product named like an item stands for it ("Milk" the product, not Milk the item twice).
    for (const p of found) seen.add(p.name.toLowerCase());
    for (const r of ranked) {
      if ('p' in r) {
        const p = r.p;
        const have = openProducts.has(p.id);
        matches.push({ key: `p${p.id}`, name: p.name, icon: itemIcon(p.icon, p.name, p.category), colour: accents[p.colour ?? categoryLook(categories, p.category)],
          sub: have ? t('list.onListShort') : p.in_stock ? t('list.leftAtHome', { count: p.in_stock }) : p.brand || t('list.inCatalog'), category: p.category, product_id: p.id, have });
        continue;
      }
      const ty = r.ty;
      const name = nameOf(ty);
      const k = name.toLowerCase();
      if (seen.has(k)) continue;
      const have = openTypes.has(ty.id) || openLower.has(k);
      seen.add(k);
      matches.push({ key: `t${ty.id}`, name, icon: itemIcon(ty.icon, name, ty.category), colour: accents[ty.colour ?? categoryLook(categories, ty.category)],
        sub: have ? t('list.onListShort') : ty.in_stock ? t('list.leftAtHome', { count: ty.in_stock }) : t('list.inCatalog'), category: ty.category, type_id: ty.id, have });
    }
    for (const e of entries) {
      const k = e.name.toLowerCase();
      if (!e.done || seen.has(k) || !k.includes(lower)) continue;
      seen.add(k);
      matches.push({ key: `e${e.id}`, name: e.name, icon: itemIcon(null, e.name, e.category), colour: colourOf(e.category), sub: t('list.boughtBefore'), category: e.category });
    }
    matches.splice(MATCHES);
  }

  const might: (Tile & Pick)[] = [];
  const seen = new Set(openLower);
  for (const p of overview.data?.low_stock ?? []) {
    const k = p.name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    might.push({ key: `l${p.id}`, name: p.name, icon: itemIcon(p.icon, p.name, p.category), colour: accents[p.colour ?? categoryLook(categories, p.category)], sub: t('list.leftAtHome', { count: p.in_stock }), category: p.category, product_id: p.id });
  }
  for (const p of again.data ?? []) {
    const k = p.name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    might.push({ key: `a${p.id}`, name: p.name, icon: itemIcon(p.icon, p.name, p.category), colour: accents[p.colour ?? categoryLook(categories, p.category)], sub: t('list.buyAgain'), category: p.category, product_id: p.id });
  }
  for (const st of overview.data?.use_soon ?? []) {
    const k = st.product_name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    const d = st.days_left ?? 0;
    const sub = d <= 0 ? t('list.expiresToday') : d === 1 ? t('list.expiresTomorrow') : t('list.expiresIn', { count: d });
    might.push({ key: `s${st.id}`, name: st.product_name, icon: st.icon ?? suggestIcon(st.product_name), colour: accents.rose, sub, category: st.category, product_id: st.product_id });
  }
  const shown = q ? might.filter((m) => m.name.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : might.slice(0, 8);
  const groups = useMemo(() => browseByCategory(types, categories, q, i18n.language), [types, categories, q, i18n.language]);
  const fold = (key: string) => setUnfolded((u) => {
    const next = new Set(u);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  // A tap adds it right away and the toast can undo it (#243). The field empties at once for the next
  // item (#296), and the sheet stays open until it is swiped down.
  // A long-press adds it too and opens its details, to say what exactly or how many in one go.
  const pick = (p: Pick, edit = false) => {
    onClearText();
    add.mutate(p, {
      onSuccess: ({ entry, did, before }) => {
        onAdded(entry, did, before);
        if (edit) onEdit(entry);
      },
    });
  };
  // Already on the list: a tap counts it up, a long-press opens its details.
  const listed = (p: Pick) => { const e = sameEntry(entries, p); return e && !e.done ? e : undefined; };
  const listedAmount = (p: Pick) => { const e = listed(p); return (e && amountLabel(e.amount, e.unit)) || undefined; };
  const editListed = (p: Pick) => { const e = listed(p); if (e) onEdit(e); };
  if (!ready) return null;
  return (
    <Animated.View style={[{ flexGrow: 0, flexShrink: 1, maxHeight: '67%', backgroundColor: dark.bar, borderTopLeftRadius: radii.bar, borderTopRightRadius: radii.bar, borderTopWidth: 1, borderColor: dark.line }, pull.style]}>
      {/* The grip says it can be pulled down to close, as on a sheet. It stays above the list and a pull on it
          always closes, also when the list below can scroll (#281). */}
      <View {...pull.grip}
        style={{ alignItems: 'center', paddingTop: 10, paddingBottom: 12, touchAction: 'none' } as object}>
        <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: dark.lineStrong }} />
      </View>
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={[s.content, { paddingTop: 0, paddingBottom: 24 }]} keyboardShouldPersistTaps="handled" {...pull.props}>
      {!!q && (
        <>
          <Text style={label}>{t('list.matches').toUpperCase()}</Text>
          <Grid>
            {[
              ...matches.map((m) => (m.have
                ? <TileView key={m.key} tile={{ ...m, corner: listedAmount(m) }} onList hint={t('list.oneMore')} onPress={() => pick(m)} onLongPress={() => editListed(m)} />
                : <TileView key={m.key} tile={m} plus onPress={() => pick(m)} onLongPress={() => pick(m, true)} />)),
              <TileView key="new" tile={{ key: 'new', name: `“${q}”`, icon: suggestIcon(q), colour: dark.muted, sub: t('list.newItem') }} dashed plus
                onPress={() => pick({ name: q })} onLongPress={() => pick({ name: q }, true)} />,
            ]}
          </Grid>
        </>
      )}
      {shown.length > 0 && (
        <>
          <Text style={[label, { marginTop: q ? 6 : 0 }]}>{t('list.mightNeed').toUpperCase()}</Text>
          <Grid>{shown.map((m) => <TileView key={m.key} tile={m} plus onPress={() => pick(m)} onLongPress={() => pick(m, true)} />)}</Grid>
        </>
      )}
      {groups.length > 0 && (!!q || shown.length === 0) && (
        <View style={{ gap: 6, marginTop: 6 }}>
          <Text style={label}>{(q ? t('list.inCategories') : t('list.allCategories')).toUpperCase()}</Text>
          {groups.map((g) => {
            const on = unfolded.has(g.key);
            const colour = accents[g.colour];
            return (
              <View key={g.key} style={{ gap: 8 }}>
                <Pressable onPress={() => fold(g.key)} accessibilityRole="button" accessibilityState={{ expanded: on }}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 12, borderRadius: radii.card,
                    backgroundColor: dark.surface, borderLeftWidth: 4, borderLeftColor: colour, opacity: pressed ? 0.7 : 1 })}>
                  <Icon name={g.icon ?? itemIcon(null, g.name, g.key)} size={20} color={colour} />
                  <Text style={{ flex: 1, fontWeight: '600', fontSize: 15 }} numberOfLines={1}>{g.name}</Text>
                  <Text style={s.muted}>{g.items.length}</Text>
                  <Glyph name={on ? 'down' : 'next'} size={18} color={dark.muted} />
                </Pressable>
                {on && (
                  <Grid>
                    {g.items.map((ty) => {
                      const name = nameOf(ty);
                      const here = openTypes.has(ty.id) || openLower.has(name.toLowerCase());
                      const tile = { key: `c${ty.id}`, name, icon: itemIcon(ty.icon, name, ty.category), colour: accents[ty.colour ?? g.colour],
                        sub: here ? t('list.onListShort') : ty.in_stock ? t('list.leftAtHome', { count: ty.in_stock }) : undefined };
                      return here
                        ? <TileView key={tile.key} tile={{ ...tile, corner: listedAmount({ name, type_id: ty.id }) }} onList hint={t('list.oneMore')}
                            onPress={() => pick({ name, category: ty.category, type_id: ty.id })} onLongPress={() => editListed({ name, type_id: ty.id })} />
                        : <TileView key={tile.key} tile={tile} plus onPress={() => pick({ name, category: ty.category, type_id: ty.id })}
                            onLongPress={() => pick({ name, category: ty.category, type_id: ty.id }, true)} />;
                    })}
                  </Grid>
                )}
              </View>
            );
          })}
        </View>
      )}
      </ScrollView>
    </Animated.View>
  );
}

/**
 * The list while adding (#243): what is already on it stays in sight above the search, in at least a third
 * of the screen and more when the search shows little.
 * It scrolls to show the rest, and a pull down from its top closes adding, like the panel below.
 */
function ListPeek({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const pull = usePullToClose(onClose);
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 10 }}
      keyboardShouldPersistTaps="handled" {...pull}>
      {children}
    </ScrollView>
  );
}

/**
 * In a store: history products worth a look (#112), on sale here or in an aisle the list walks, so they are
 * not forgotten. Tap adds one. Never-buy and listed ones never show; online only, and quiet when it fails.
 */
function StoreMatches({ list, store, categories }: { list: ListDetail; store: Store; categories: CategoryLook[] }) {
  const { t, i18n } = useTranslation();
  const found = useQuery({ queryKey: ['history', 'store-match', store.id, list.id], queryFn: () => api.storeMatch(store.id, list.id), retry: false });
  const add = useAdd(list.id);
  if (!found.data?.length) return null;
  return (
    <View style={{ gap: 10, marginTop: 6 }}>
      <Text style={label}>{t('list.worthALook').toUpperCase()}</Text>
      <Grid>
        {found.data.map(({ product: p, reason, aisle, amount_cents }) => {
          const sale = reason === 'on_sale';
          // On sale: the % badge says so, the line under the name gives the price.
          const sub = sale ? (amount_cents != null ? formatPrice(amount_cents, 'CHF', i18n.language) : t('list.onSale')) : aisle ?? undefined;
          const tile = { key: `m${p.id}`, name: p.name, icon: itemIcon(p.icon, p.name, p.category), colour: accents[p.colour ?? categoryLook(categories, p.category)], sub, badge: sale ? '%' : undefined };
          return <TileView key={tile.key} tile={tile} plus onPress={() => add.mutate({ name: p.name, category: p.category, product_id: p.id })} />;
        })}
      </Grid>
    </View>
  );
}

/**
 * Sends the open list as text to someone who isn't on Fooddex (#80): the share sheet on the phone, and in a
 * browser the share sheet where there is one, else the clipboard.
 */
function ShareList({ list, line }: { list: ListDetail; line: (e: ListEntry) => string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const send = useMutation({
    mutationFn: async () => {
      const message = listText(list, line);
      const nav = Platform.OS === 'web' ? (globalThis.navigator as Navigator | undefined) : undefined;
      if (nav && !nav.share) {
        await nav.clipboard.writeText(message);
        setCopied(true);
        return;
      }
      try {
        await Share.share({ title: list.name, message });
      } catch (e) {
        if ((e as Error)?.name !== 'AbortError') throw e; // closed the browser's share sheet
      }
    },
  });
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Button small kind="quiet" icon="link" label={t('list.share')} disabled={send.isPending} onPress={() => { setCopied(false); send.mutate(); }} />
      {(copied || send.isError) && <Text style={s.muted}>{send.isError ? t('common.error') : t('list.shareCopied')}</Text>}
    </View>
  );
}

/** Starred items and products not on this list yet: one tap adds them. Shown on the list. */
function FavouriteTiles({ list }: { list: ListDetail | undefined }) {
  const { t, i18n } = useTranslation();
  const overview = useQuery({ queryKey: ['overview'], queryFn: api.overview });
  const add = useAdd(list?.id ?? 0);
  const open = list?.groups.flatMap((g) => g.entries).filter((e) => !e.done) ?? [];
  const favs = (overview.data?.favourites ?? []).filter((f) => !open.some((e) => f.kind === 'product'
    ? e.product_id === f.id
    : e.type_id === f.id || [f.name_de, f.name_en].some((n) => n.toLowerCase() === e.name.toLowerCase())));
  if (!list || favs.length === 0) return null;
  return (
    <View style={{ gap: 10, marginTop: 6 }}>
      <Text style={label}>{t('fav.title').toUpperCase()}</Text>
      <Grid>
        {favs.map((f) => {
          const name = favouriteName(f, i18n.language);
          return (
            <TileView key={`${f.kind}${f.id}`} plus
              tile={{ key: `${f.kind}${f.id}`, name, icon: favouriteIcon(f), colour: favouriteColour(f), sub: f.in_stock ? t('fav.atHome', { count: f.in_stock }) : f.brand ?? t('fav.noneAtHome') }}
              onPress={() => add.mutate({ name, category: f.category, ...(f.kind === 'product' ? { product_id: f.id } : { type_id: f.id }) })} />
          );
        })}
      </Grid>
    </View>
  );
}

/** The add bar at the bottom: one field, no chips above it while typing (#243). */
function AddBar({ text, setText, adding, setAdding, listId, onAdded, onScan }: {
  text: string; setText: (v: string) => void; adding: boolean; setAdding: (v: boolean) => void; listId: number;
  onAdded: OnAdded; onScan: () => void;
}) {
  const { t } = useTranslation();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const add = useAdd(listId);
  const close = () => { setText(''); setAdding(false); input.current?.blur(); };
  // Opened from elsewhere (a push up on the list): bring up the keyboard too.
  useEffect(() => { if (adding && !input.current?.isFocused()) input.current?.focus(); }, [adding]);
  // A swipe up on the bar opens the search, a swipe down closes it.
  const swipe = useSwipe(() => { if (!adding) input.current?.focus(); }, () => { if (adding) close(); });
  const submit = () => {
    const name = text.trim();
    if (!name) return close();
    // Empty at once for the next item (#296); back if it couldn't be added.
    setText('');
    input.current?.focus();
    add.mutate(parseAmount(name), {
      onSuccess: ({ entry, did, before }) => onAdded(entry, did, before),
      onError: () => setText(name),
    });
  };
  return (
    <View {...swipe} style={{ paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, gap: 10, backgroundColor: adding ? dark.bar : undefined }}>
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
  const add = useAdd(list.id);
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
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {verdict.tone === 'rose' && (
            <Button kind="outline" label={t('list.checkAnyway')} style={{ flexGrow: 1, flexBasis: 140 }} onPress={() => { tick(verdict.entry); next(); }} />
          )}
          {/* At home, scanning what ran out (#280): onto the list, not ticked off. */}
          {verdict.tone === 'butter' && (
            <Button kind="outline" label={t('list.checkAddOnly')} style={{ flexGrow: 1, flexBasis: 140 }} disabled={add.isPending}
              onPress={() => add.mutate({ name: verdict.scanned.name, category: verdict.scanned.category, product_id: verdict.scanned.id }, { onSuccess: next })} />
          )}
          {verdict.tone === 'butter' && (
            <Button kind="outline" label={t('list.checkAdd')} style={{ flexGrow: 1, flexBasis: 140 }}
              onPress={() => add.mutate({ name: verdict.scanned.name, category: verdict.scanned.category, product_id: verdict.scanned.id }, { onSuccess: ({ entry }) => { tick(entry); next(); } })} />
          )}
          <Button label={t('list.checkNext')} style={{ flexGrow: 1, flexBasis: 140 }} onPress={next} />
        </View>
      )}
      <Button kind="quiet" label={t('common.done')} onPress={close} />
    </Sheet>
  );
}

/**
 * Where you shop: this list's stores (or the nearest by location), and any other chain or branch,
 * which then joins the list's stores. A chain without a branch here gets one on the spot.
 */
function StoreSheet({ open, list, auto, nearHere, onPick, onSort, onClose }: {
  open: boolean; list: ListDetail; auto: boolean; nearHere: Store[]; onPick: (id: number) => void; onSort: () => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const nav = useNav();
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains, enabled: open });
  const [branchFor, setBranchFor] = useState<number | null>(null);
  const [branch, setBranch] = useState('');
  const [query, setQuery] = useState('');
  const linkedIds = list.stores.map((st) => st.id);
  // Picking a store from elsewhere adds it to this list's stores, so it is there next time.
  const link = useMutation({
    mutationFn: async (storeId: number) => {
      if (!linkedIds.includes(storeId)) await api.setListStores(list.id, [...linkedIds, storeId]);
      return storeId;
    },
    onSuccess: (id) => { qc.invalidateQueries(); setBranchFor(null); setBranch(''); onPick(id); },
  });
  const newBranch = useMutation({
    mutationFn: (a: { chain_id: number; name: string }) => api.createStore(a),
    onSuccess: (st) => link.mutate(st.id),
  });
  const q = query.trim().toLowerCase();
  const others = (chains.data?.chains ?? [])
    .filter((c) => !q || c.name.toLowerCase().includes(q) || c.stores.some((st) => st.name.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const close = () => { setBranchFor(null); setQuery(''); onClose(); };
  return (
    <Sheet open={open} onClose={close}>
      <Text style={[s.h2, { fontSize: 20 }]}>{t('list.pickStore')}</Text>
      <SheetScroll style={{ maxHeight: 460 }} contentContainerStyle={{ gap: 12 }} keyboardShouldPersistTaps="handled">
        {list.stores.length > 0 && (
          <Choice label={t('list.listStores')} value={list.store?.id ?? null} onChange={(id) => id != null && onPick(id)}
            options={list.stores.map((st) => [st.id, st.label] as [number, string])} />
        )}
        {nearHere.length > 0 && <Text style={s.muted}>{t('list.alsoNear')}: {nearHere.map((x) => x.label).join(', ')}</Text>}
        {list.stores.some((st) => st.latitude != null) && (
          <Pressable onPress={() => api.updateList(list.id, { auto_store: !auto }).then(() => qc.invalidateQueries())} style={[s.row, { minHeight: 44 }]}>
            <Text style={{ flex: 1 }}>{t('list.autoStore')}</Text>
            <Text style={{ color: auto ? accents.mint : dark.muted, fontWeight: '700' }}>{auto ? t('common.on') : t('common.off')}</Text>
          </Pressable>
        )}
        <Text style={[label, { marginTop: 4 }]}>{t('list.otherStores').toUpperCase()}</Text>
        <Field value={query} onChange={setQuery} placeholder={t('list.searchStores')} />
        {others.map((c) => {
          const branches = c.stores.filter((st) => !linkedIds.includes(st.id));
          return (
            <View key={c.id} style={{ gap: 8 }}>
              <Text style={{ fontWeight: '700', fontSize: 15 }}>{c.name}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {branches.map((st) => (
                  <Pressable key={st.id} onPress={() => link.mutate(st.id)} accessibilityRole="button"
                    style={{ height: 36, paddingHorizontal: 12, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: dark.ground, borderWidth: 1, borderColor: dark.line }}>
                    <Text style={{ fontWeight: '600' }}>{st.name}</Text>
                  </Pressable>
                ))}
                {branchFor !== c.id && (
                  <Pressable onPress={() => { setBranchFor(c.id); setBranch(''); }} accessibilityRole="button"
                    style={{ height: 36, paddingHorizontal: 12, borderRadius: radii.chip, justifyContent: 'center', borderWidth: 1, borderStyle: 'dashed', borderColor: dark.lineStrong, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Glyph name="plus" size={14} color={accents.mint} />
                    <Text style={{ fontWeight: '600' }}>{branches.length || c.stores.length ? t('list.addBranch') : t('list.shopHere', { chain: c.name })}</Text>
                  </Pressable>
                )}
              </View>
              {branchFor === c.id && (
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <Field value={branch} onChange={setBranch} placeholder={t('list.branchName')} autoFocus style={{ flex: 1 }}
                    onSubmit={() => branch.trim() && newBranch.mutate({ chain_id: c.id, name: branch.trim() })} />
                  <Button small label={t('list.add')} disabled={!branch.trim() || newBranch.isPending}
                    onPress={() => newBranch.mutate({ chain_id: c.id, name: branch.trim() })} />
                </View>
              )}
            </View>
          );
        })}
      </SheetScroll>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {list.store && <Button kind="outline" label={t('list.changeOrder')} style={{ flex: 1 }} onPress={onSort} />}
        <Button kind="outline" icon="store" label={t('list.manageStores')} style={{ flex: 1 }}
          onPress={() => { close(); nav.go({ name: 'stores' }); }} />
      </View>
    </Sheet>
  );
}

/** Where changes to the order go: the chain's aisles (all branches that follow it) or this branch's own. */
function useStoreOrder(store: Store) {
  const detail = useQuery({ queryKey: ['store', store.id], queryFn: () => api.store(store.id) });
  const forChain = detail.data?.aisles_from === 'chain' && store.chain_id != null;
  const owner = forChain ? { chain_id: store.chain_id! } : { store_id: store.id };
  return { detail, forChain, owner };
}

/**
 * Sort mode: the list grouped by aisle, with each aisle moved up or down in the walking order and
 * each item movable to another aisle. Saved for the store being shopped, at the level its aisles come from.
 */
function SortPanel({ list, store, onMove, onEditAisle, onDone }: {
  list: ListDetail; store: Store; onMove: (e: ListEntry) => void; onEditAisle: (a: Aisle | 'new') => void; onDone: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { detail, forChain, owner } = useStoreOrder(store);
  const [error, setError] = useState<string | null>(null);
  const aisles = detail.data?.aisles ?? [];
  const groups = list.groups.filter((g) => !g.only_at && g.entries.some((e) => !e.done));
  const shown = groups.filter((g) => g.aisle_id != null).map((g) => g.aisle_id!);
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : t('list.sortOffline'));
  const order = useMutation({
    mutationFn: (ids: number[]) => api.orderAisles(ids),
    onSuccess: () => qc.invalidateQueries(),
    onError: fail,
  });
  // Up: in front of the aisle above it on this list (aisles with nothing on the list keep their place).
  const move = (id: number, dir: -1 | 1) => {
    const k = shown.indexOf(id);
    const other = shown[k + dir];
    if (other == null) return;
    const ids = aisles.map((a) => a.id).filter((x) => x !== id);
    const at = ids.indexOf(other);
    ids.splice(dir < 0 ? at : at + 1, 0, id);
    order.mutate(ids);
  };
  // Categories no aisle covers yet become aisles, in the order they show now.
  const makeAisles = useMutation({
    mutationFn: async (names: string[]) => {
      for (const name of names) await api.createAisle({ ...owner, name, categories: [name] });
    },
    onSuccess: () => qc.invalidateQueries(),
    onError: fail,
  });
  const loose = groups.filter((g) => g.aisle_id == null).map((g) => g.title);
  return (
    <ScrollView contentContainerStyle={[s.content, { paddingBottom: 24 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: radii.card, backgroundColor: brand.green }}>
        <Glyph name="list" size={20} color={accents.mint} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '700' }}>{t('list.sortingFor', { store: store.label })}</Text>
          <Text style={{ fontSize: 12, color: brand.greenLight }}>
            {forChain ? t('list.savedForChain', { chain: store.chain_name ?? '' }) : t('list.savedForBranch')}
          </Text>
        </View>
        <Button small kind="light" label={t('common.done')} onPress={onDone} />
      </View>
      {!!error && <Text style={{ color: accents.rose }}>{error}</Text>}
      {groups.map((g) => {
        const k = g.aisle_id != null ? shown.indexOf(g.aisle_id) : -1;
        const c = accents[categoryColour(g.entries[0]?.category ?? g.title)];
        return (
          <View key={`${g.aisle_id ?? 'c'}-${g.title}`} style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: c }} />
              {g.aisle_id != null ? (
                <Pressable style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }} accessibilityRole="button" accessibilityHint={t('list.editAisle')}
                  onPress={() => { const a = aisles.find((x) => x.id === g.aisle_id); if (a) onEditAisle(a); }}>
                  <Text style={label}>{g.title.toUpperCase()}</Text>
                  <Glyph name="edit" size={14} color={dark.muted} />
                </Pressable>
              ) : (
                <Text style={[label, { flex: 1 }]}>{t('list.noAisle', { category: g.title }).toUpperCase()}</Text>
              )}
              {g.aisle_id != null && (
                <>
                  <SortButton glyph="up" label={t('list.aisleUp')} disabled={k <= 0 || order.isPending} onPress={() => move(g.aisle_id!, -1)} />
                  <SortButton glyph="down" label={t('list.aisleDown')} disabled={k >= shown.length - 1 || order.isPending} onPress={() => move(g.aisle_id!, 1)} />
                </>
              )}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {g.entries.filter((e) => !e.done).map((e) => (
                <Pressable key={e.id} onPress={() => onMove(e)} accessibilityRole="button" accessibilityHint={t('list.moveHint')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, paddingHorizontal: 12, borderRadius: radii.chip, borderWidth: 1.5, borderColor: c, backgroundColor: dark.surface }}>
                  <Icon name={suggestIcon(e.name)} size={18} color={c} />
                  <Text style={{ fontWeight: '600' }}>{e.name}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        );
      })}
      {loose.length > 0 && (
        <Button kind="outline" label={t('list.makeAisles', { count: loose.length })} disabled={makeAisles.isPending} onPress={() => makeAisles.mutate(loose)} />
      )}
      <Button kind="outline" icon="plus" label={t('list.addAisle')} onPress={() => onEditAisle('new')} />
      <Text style={s.muted}>{t('list.sortHint')}</Text>
    </ScrollView>
  );
}

function SortButton({ glyph, label: name, disabled, onPress }: { glyph: Glyph; label: string; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={name} hitSlop={6}
      style={{ width: 40, height: 36, borderRadius: radii.button, borderWidth: 1, borderColor: dark.lineStrong, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.35 : 1 }}>
      <Glyph name={glyph} size={18} />
    </Pressable>
  );
}

const itemKey = (name: string) => name.toLowerCase().split(/\s+/).filter(Boolean).join(' ');

/** Chips for picking an aisle, plus a dashed one that names a new aisle right there. */
function AisleChips({ aisles, current, suggested, busy, onPick, onNew }: {
  aisles: Aisle[]; current?: string | null; suggested?: string; busy?: boolean; onPick: (a: Aisle) => void; onNew: (name: string) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState<string | null>(null);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {aisles.map((a) => {
          const on = a.name === current;
          const tip = !on && a.name === suggested;
          return (
            <Pressable key={a.id} onPress={() => onPick(a)} disabled={busy} accessibilityRole="button" accessibilityState={{ selected: on }}
              style={{ height: 40, paddingHorizontal: 14, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: on ? dark.text : dark.ground, borderWidth: 1, borderColor: on ? dark.text : tip ? accents.mint : dark.line }}>
              <Text style={{ fontWeight: '600', color: on ? dark.ink : tip ? accents.mint : dark.text }}>{tip ? t('list.suggestedChip', { section: a.name }) : a.name}</Text>
            </Pressable>
          );
        })}
        {name == null && (
          <Pressable onPress={() => setName('')} accessibilityRole="button"
            style={{ height: 40, paddingHorizontal: 12, borderRadius: radii.chip, justifyContent: 'center', borderWidth: 1, borderStyle: 'dashed', borderColor: dark.lineStrong, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Glyph name="plus" size={14} color={accents.mint} />
            <Text style={{ fontWeight: '600' }}>{t('list.newAisle')}</Text>
          </Pressable>
        )}
      </View>
      {name != null && (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Field value={name} onChange={setName} placeholder={t('list.aisleName')} autoFocus style={{ flex: 1 }}
            onSubmit={() => name.trim() && onNew(name.trim())} />
          <Button small label={t('list.add')} disabled={!name.trim() || busy} onPress={() => onNew(name.trim())} />
        </View>
      )}
    </View>
  );
}

/**
 * Where is this item in this store: the whole category moves to an aisle (the usual case), or only this
 * item does. A new aisle can be named right here, while shopping.
 */
function MoveSheet({ entry, current, store, onClose }: { entry: ListEntry | null; current: string | null; store: Store; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { detail, forChain, owner } = useStoreOrder(store);
  const [error, setError] = useState<string | null>(null);
  const [whole, setWhole] = useState<boolean | null>(null);
  const suggested = useSuggestedSection(entry, current, store);
  const key = entry ? itemKey(entry.name) : '';
  // The item's own spot, at the branch or its chain; moving the whole category lets it follow again.
  const own = [...(detail.data?.placements ?? []), ...(detail.data?.chain_placements ?? [])].filter((p) => itemKey(p.item) === key);
  const all = whole ?? own.length === 0;
  const cat = entry?.category ?? '';
  const move = useMutation({
    mutationFn: async (target: Aisle | string) => {
      if (all) {
        if (typeof target === 'string') await api.createAisle({ ...owner, name: target, categories: [cat] });
        else await api.updateAisle(target.id, { categories: [...target.categories.filter((c) => c !== cat), cat] });
        for (const p of own) await api.unplaceItem(p.id);
      } else {
        const name = typeof target === 'string' ? (await api.createAisle({ ...owner, name: target })).name : target.name;
        await api.placeItem({ ...owner, item: entry!.name, aisle_name: name });
      }
    },
    onSuccess: () => { qc.invalidateQueries(); setError(null); onClose(); },
    onError: (e) => setError(e instanceof ApiError ? e.message : t('list.sortOffline')),
  });
  if (!entry) return null;
  return (
    <Sheet open={!!entry} onClose={onClose}>
      <Text style={[s.h2, { fontSize: 20 }]}>{t('list.moveTitle', { name: entry.name })}</Text>
      <Text style={s.muted}>{forChain ? t('list.savedForChain', { chain: store.chain_name ?? '' }) : t('list.savedForBranch')}</Text>
      <Choice value={all ? 'all' : 'one'} onChange={(v) => setWhole(v === 'all')}
        options={[['all', t('list.moveAll', { category: cat })], ['one', t('list.moveOnly', { name: entry.name })]]} />
      <AisleChips aisles={detail.data?.aisles ?? []} current={current} suggested={suggested?.section.name} busy={move.isPending} onPick={(a) => move.mutate(a)} onNew={(n) => move.mutate(n)} />
      {!!error && <Text style={{ color: accents.rose }}>{error}</Text>}
      <Button kind="quiet" label={t('common.cancel')} onPress={onClose} />
    </Sheet>
  );
}

/** Name an aisle and choose the categories it holds; a category sits in one aisle per store. */
function AisleSheet({ aisle, store, onClose }: { aisle: Aisle | 'new' | null; store: Store; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { detail, owner } = useStoreOrder(store);
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const editing = aisle && aisle !== 'new' ? aisle : null;
  const [name, setName] = useState(editing?.name ?? '');
  const [picked, setPicked] = useState<string[]>(editing?.categories ?? []);
  const [extra, setExtra] = useState('');
  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : t('list.sortOffline'));
  const done = () => { qc.invalidateQueries(); onClose(); };
  const save = useMutation({
    mutationFn: () => editing
      ? api.updateAisle(editing.id, { name: name.trim(), categories: picked })
      : api.createAisle({ ...owner, name: name.trim(), categories: picked }),
    onSuccess: done, onError: fail,
  });
  const remove = useMutation({ mutationFn: () => api.deleteAisle(editing!.id), onSuccess: done, onError: fail });
  if (!aisle) return null;
  const aisles = detail.data?.aisles ?? [];
  const holder = (c: string) => aisles.find((a) => a.id !== editing?.id && a.categories.includes(c))?.name;
  const options = [...new Set([...picked, ...(cats.data ?? [])])];
  const flip = (c: string) => setPicked((p) => (p.includes(c) ? p.filter((x) => x !== c) : [...p, c]));
  const addExtra = () => { const c = extra.trim(); if (c) { setPicked((p) => (p.includes(c) ? p : [...p, c])); setExtra(''); } };
  return (
    <Sheet open onClose={onClose}>
      <Text style={[s.h2, { fontSize: 20 }]}>{editing ? t('list.editAisle') : t('list.addAisle')}</Text>
      <Field label={t('list.aisleName')} value={name} onChange={setName} autoFocus={!editing} />
      <Text style={{ color: dark.muted, fontSize: 13 }}>{t('list.aisleCategories')}</Text>
      <SheetScroll style={{ maxHeight: 260 }} contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} keyboardShouldPersistTaps="handled">
        {options.map((c) => {
          const on = picked.includes(c);
          const other = holder(c);
          const col = accents[categoryColour(c)];
          return (
            <Pressable key={c} onPress={() => flip(c)} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
              style={{ height: 36, paddingHorizontal: 12, borderRadius: radii.chip, flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1.5, borderColor: on ? col : dark.line, backgroundColor: on ? dark.surface : dark.ground }}>
              {on && <Glyph name="check" size={14} color={col} />}
              <Text style={{ fontWeight: '600' }}>{c}</Text>
              {!!other && (on || other !== c) && <Text style={{ color: dark.muted, fontSize: 12 }}>{on ? t('list.takenFrom', { aisle: other }) : other}</Text>}
            </Pressable>
          );
        })}
      </SheetScroll>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Field value={extra} onChange={setExtra} placeholder={t('list.newCategory')} style={{ flex: 1 }} onSubmit={addExtra} />
        <Button small kind="outline" label={t('list.add')} disabled={!extra.trim()} onPress={addExtra} />
      </View>
      {!!error && <Text style={{ color: accents.rose }}>{error}</Text>}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {editing && <Button kind="danger" icon="trash" label={t('common.delete')} style={{ flex: 1 }} disabled={remove.isPending} onPress={() => remove.mutate()} />}
        <Button kind="quiet" label={t('common.cancel')} style={{ flex: 1 }} onPress={onClose} />
        <Button label={t('common.save')} style={{ flex: 1.3 }} disabled={!name.trim() || save.isPending} onPress={() => save.mutate()} />
      </View>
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
      <SheetScroll style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 10 }} keyboardShouldPersistTaps="handled">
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
      </SheetScroll>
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

/** "Probably in Pasta (Pasta)": one tap places the item there for this store, as Move > Only this item would. */
function SuggestedSection({ entry, current, store }: { entry: ListEntry; current: string | null; store: Store }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { owner } = useStoreOrder(store);
  const found = useSuggestedSection(entry, current, store);
  const [error, setError] = useState<string | null>(null);
  const place = useMutation({
    mutationFn: () => api.placeItem({ ...owner, item: entry.name, aisle_name: found!.section.name }),
    onSuccess: () => { setError(null); void qc.invalidateQueries(); },
    onError: (e) => setError(e instanceof ApiError ? e.message : t('list.sortOffline')),
  });
  if (!found) return null;
  const text = t(found.why === 'name' ? 'list.suggested' : 'list.suggestedNeighbours', { section: found.section.name, tag: found.tag });
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: radii.card, borderWidth: 1, borderStyle: 'dashed', borderColor: accents.mint }}>
        <Glyph name="pin" size={20} color={accents.mint} />
        <Text style={{ flex: 1, fontSize: 14 }}>{text}</Text>
        <Pressable onPress={() => place.mutate()} disabled={place.isPending} hitSlop={8} accessibilityRole="button">
          <Text style={s.link}>{t('list.putThere')}</Text>
        </Pressable>
      </View>
      {!!error && <Text style={{ color: accents.rose }}>{error}</Text>}
    </View>
  );
}

/** A field that opens into a list to pick one value from: for long lists, where chips would fill the sheet. */
function Dropdown<T extends string | number>({ label, value, valueLabel, options, onChange }: {
  label: string; value: T; valueLabel: string; options: [T, string][]; onChange: (v: T) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: dark.muted, fontSize: 13 }}>{label}</Text>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 12, borderRadius: radii.card,
          backgroundColor: dark.ground, borderWidth: 1, borderColor: open ? accents.mint : dark.lineStrong, opacity: pressed ? 0.7 : 1 })}>
        <Text style={{ flex: 1, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{valueLabel}</Text>
        <Glyph name={open ? 'up' : 'down'} size={18} color={dark.muted} />
      </Pressable>
      {open && (
        <SheetScroll style={{ maxHeight: 260, borderRadius: radii.card, backgroundColor: dark.ground }} contentContainerStyle={{ padding: 6 }} nestedScrollEnabled>
          {options.map(([v, name]) => {
            const on = v === value;
            return (
              <Pressable key={String(v)} onPress={() => { onChange(v); setOpen(false); }} accessibilityRole="radio" accessibilityState={{ selected: on }}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 8, borderRadius: radii.button, backgroundColor: pressed ? dark.surface : 'transparent' })}>
                <Text style={{ flex: 1, fontSize: 15, fontWeight: on ? '700' : '500', color: on ? accents.mint : dark.text }}>{name}</Text>
                {on && <Glyph name="check" size={18} color={accents.mint} />}
              </Pressable>
            );
          })}
        </SheetScroll>
      )}
    </View>
  );
}

type OnlyScope = 'entry' | 'product' | 'type';

/**
 * "Only at" as one dropdown: this time only (the entry), or always for the exact product or for the
 * item in any brand (store rules). Shows what the product, brand or item already says when the
 * entry has no choice of its own.
 */
function OnlyAtPicker({ entry, productName }: { entry: ListEntry; productName: string | null }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const rules = useQuery({ queryKey: ['rules', 'all'], queryFn: () => api.rules({}) });
  const where = useQuery({ queryKey: ['where', entry.id], queryFn: () => api.whereToGet(entry.id) });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const only = (rules.data ?? []).filter((r) => r.kind === 'only' && r.chain_id != null);
  const productRules = entry.product_id != null ? only.filter((r) => r.product_id === entry.product_id) : [];
  const typeRules = entry.type_id != null ? only.filter((r) => r.type_id === entry.type_id) : [];
  const from: OnlyScope = entry.chain_id != null ? 'entry' : productRules.length ? 'product' : typeRules.length ? 'type' : 'entry';
  const [scope, setScope] = useState<OnlyScope>(from);
  const all = [...(chains.data?.chains ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const nameOf = (id: number | null) => all.find((c) => c.id === id)?.name;
  const current = entry.chain_id != null ? [entry.chain_id]
    : (productRules.length ? productRules : typeRules).map((r) => r.chain_id!);
  // A brand's chains (Coop brands only at Coop) come from the server's "where to get it".
  const fromBrand = !current.length ? (where.data?.chains ?? []).map((c) => c.name) : [];
  const value = current.length ? current.map(nameOf).filter(Boolean).join(', ') : fromBrand.length ? fromBrand.join(', ') : t('list.anyChain');
  const source = entry.chain_id != null ? t('list.onlyThisTime') : productRules.length ? t('list.onlyFromProduct')
    : typeRules.length ? t('list.onlyFromItem') : fromBrand.length ? t('list.onlyFromBrand') : '';

  const pick = useMutation({
    mutationFn: async (chainId: number | null) => {
      if (scope === 'entry') return api.updateEntry(entry.id, { chain_id: chainId });
      // Always: replace the product's or item's "only" chains, and drop this entry's own choice.
      const old = scope === 'product' ? productRules : typeRules;
      for (const r of old) await api.deleteRule(r.id);
      if (chainId != null) {
        await api.addRule({ kind: 'only', chain_id: chainId, ...(scope === 'product' ? { product_id: entry.product_id } : { type_id: entry.type_id }) });
      }
      if (entry.chain_id != null) await api.updateEntry(entry.id, { chain_id: null });
    },
    onSuccess: () => { setOpen(false); setQuery(''); qc.invalidateQueries(); },
  });
  const scopes: [OnlyScope, string][] = [['entry', t('list.onlyThisTime')]];
  if (entry.product_id != null) scopes.push(['product', productName ?? t('list.exactProduct')]);
  if (entry.type_id != null) scopes.push(['type', t('list.onlyAnyBrand', { name: entry.name })]);
  const q = query.trim().toLowerCase();
  const shown = all.filter((c) => !q || c.name.toLowerCase().includes(q));

  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: dark.muted, fontSize: 13 }}>{t('list.onlyAtLabel')}</Text>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radii.card,
          backgroundColor: dark.ground, borderWidth: 1, borderColor: open ? accents.mint : dark.lineStrong, opacity: pressed ? 0.7 : 1 })}>
        <Glyph name="store" size={18} color={current.length || fromBrand.length ? accents.mint : dark.muted} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{value}</Text>
          {!!source && <Text style={s.muted} numberOfLines={1}>{source}</Text>}
        </View>
        <Glyph name={open ? 'up' : 'down'} size={18} color={dark.muted} />
      </Pressable>
      {open && (
        <View style={{ gap: 8, padding: 10, borderRadius: radii.card, backgroundColor: dark.ground }}>
          {scopes.length > 1 && <Segmented value={scope} onChange={setScope} options={scopes} />}
          {all.length > 8 && <Field value={query} onChange={setQuery} placeholder={t('list.searchStores')} />}
          <SheetScroll style={{ maxHeight: 260 }} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
            {[null, ...shown.map((c) => c.id)].map((id) => {
              const on = scope === from ? (id == null ? !current.length : current.includes(id)) : false;
              return (
                <Pressable key={id ?? 'any'} onPress={() => pick.mutate(id)} disabled={pick.isPending} accessibilityRole="radio" accessibilityState={{ selected: on }}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 8, borderRadius: radii.button,
                    backgroundColor: pressed ? dark.surface : 'transparent' })}>
                  <Text style={{ flex: 1, fontSize: 15, fontWeight: on ? '700' : '500', color: on ? accents.mint : dark.text }}>{id == null ? t('list.anyChain') : nameOf(id)}</Text>
                  {on && <Glyph name="check" size={18} color={accents.mint} />}
                </Pressable>
              );
            })}
          </SheetScroll>
        </View>
      )}
    </View>
  );
}

/**
 * Hold a tile: where it is in the store you are in, what exactly to get, and the rest of its details.
 * Ticking off is a tap on the tile, so this only saves or deletes.
 */
function DetailsSheet({ entry, aisle, store, onRemove, onClose, onMove }: {
  entry: ListEntry | null; aisle: string | null; store: Store | null; onRemove: (e: ListEntry) => void; onClose: () => void;
  onMove: (e: ListEntry) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  // Keyed by entry, so the form starts from the held entry each time.
  const [note, setNote] = useState(entry?.note ?? '');
  const [category, setCategory] = useState(entry?.category ?? 'Other');
  // How many: starts from the entry, else in the unit the item was last asked in.
  // The item also lists every product of it the household has had, to pick one or keep it generic.
  const type = useQuery({ queryKey: ['type', entry?.type_id], queryFn: () => api.itemType(entry!.type_id!), enabled: entry?.type_id != null });
  const [amount, setAmount] = useState<number | null>(entry?.amount ?? null);
  const [pickedUnit, setUnit] = useState<string | null>(entry?.unit ?? null);
  const unit = pickedUnit ?? type.data?.unit ?? 'pcs';
  const amountLabel = useAmountLabel();
  const more = () => setAmount((a) => (a == null ? amountStep[unit] : +(a + amountStep[unit]).toFixed(2)));
  const less = () => setAmount((a) => (a == null || a <= amountStep[unit] ? null : +(a - amountStep[unit]).toFixed(2)));
  const save = useMutation({
    mutationFn: async () => {
      // The category is the item's, so it is still there when the item is added again.
      if (category !== entry!.category) {
        if (entry!.type_id != null) await api.updateType(entry!.type_id, { category });
        else if (entry!.product_id != null) await api.updateProduct(entry!.product_id, { category });
      }
      return api.updateEntry(entry!.id, { note: note.trim(), category, amount, unit: amount == null ? null : unit });
    },
    onSuccess: () => { qc.invalidateQueries(); onClose(); },
  });
  // Any brand again: the entry keeps its item, without the exact product.
  const unlink = useMutation({
    mutationFn: () => api.updateEntry(entry!.id, { product_id: null }),
    onSuccess: () => { qc.invalidateQueries(); onClose(); },
  });
  // Which one: a product of this item, or null for any brand. Stays open so the choice shows.
  const [chosen, setChosen] = useState<number | null>(entry?.product_id ?? null);
  const choose = useMutation({
    mutationFn: (id: number | null) => api.updateEntry(entry!.id, { product_id: id }),
    onMutate: (id) => setChosen(id),
    onSuccess: () => qc.invalidateQueries(),
    onError: () => setChosen(entry?.product_id ?? null),
  });
  const kinds = type.data?.products ?? [];
  const product = useQuery({ queryKey: ['product', entry?.product_id], queryFn: () => api.product(entry!.product_id!), enabled: entry?.product_id != null });
  if (!entry) return null;
  const c = accents[categoryColour(category)];
  const p = product.data;
  const where = !store ? t('list.whereNoStore') : aisle ? t('list.whereAisle', { aisle, store: store.label }) : t('list.whereUnplaced', { store: store.label });
  return (
    <Sheet open={!!entry} onClose={onClose}>
      <View style={s.row}>
        <View style={{ width: 56, height: 56, borderRadius: radii.card, borderWidth: 1.5, borderColor: c, backgroundColor: dark.ground, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={itemIcon(product.data?.icon ?? type.data?.icon, entry.name, category)} size={30} color={c} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[s.h2, { fontSize: 20 }]}>{entry.name}</Text>
          <Text style={[s.muted, { color: c }]}>{category}{entry.reason !== 'manual' ? ` · ${t(`list.reason.${entry.reason}`)}` : ''}</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: radii.card, backgroundColor: dark.ground }}>
        <Glyph name="pin" size={20} color={aisle ? accents.mint : dark.muted} />
        <Text style={{ flex: 1, fontSize: 15, fontWeight: '600' }}>{where}</Text>
        {store && (
          <Pressable onPress={() => onMove(entry)} hitSlop={8} accessibilityRole="button" accessibilityHint={t('list.moveHint')}>
            <Text style={s.link}>{aisle ? t('list.changeAisle') : t('list.setAisle')}</Text>
          </Pressable>
        )}
      </View>
      {store && <SuggestedSection entry={entry} current={aisle} store={store} />}
      {kinds.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text style={{ color: dark.muted, fontSize: 13 }}>{t('list.whichOne')}</Text>
          {[null, ...kinds].map((k) => {
            const on = (k?.id ?? null) === chosen;
            const title = k ? [k.brand, k.name].filter(Boolean).join(' · ') : t('list.anyBrand');
            const sub = k
              ? [packSize(k), k.id === type.data?.preferred_product_id ? t('list.usual') : '', k.in_stock ? t('list.leftAtHome', { count: k.in_stock }) : ''].filter(Boolean).join(' · ')
              : t('list.anyBrandHint');
            return (
              <Pressable key={k?.id ?? 'any'} onPress={() => !on && choose.mutate(k?.id ?? null)} accessibilityRole="radio" accessibilityState={{ selected: on }}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radii.card,
                  backgroundColor: dark.ground, borderWidth: 1.5, borderColor: on ? accents.mint : 'transparent', opacity: pressed ? 0.7 : 1 })}>
                <Icon name={k ? itemIcon(k.icon, k.name, k.category) : 'basket'} size={20} color={on ? accents.mint : dark.muted} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{title}</Text>
                  {!!sub && <Text style={s.muted} numberOfLines={1}>{sub}</Text>}
                </View>
                {on && <Glyph name="check" size={18} color={accents.mint} />}
              </Pressable>
            );
          })}
        </View>
      )}
      {p && kinds.length === 0 && (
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
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {units.map((u) => {
            const on = u === unit;
            return (
              <Pressable key={u} onPress={() => { setUnit(u); if (amount != null && u !== unit) setAmount(amountStep[u]); }} accessibilityRole="radio" accessibilityState={{ selected: on }}
                style={{ height: 36, paddingHorizontal: 14, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: on ? dark.text : dark.ground }}>
                <Text style={{ color: on ? dark.ink : dark.text, fontWeight: '600' }}>{t(`list.unit.${u}`)}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <Field label={t('list.whatExactly')} value={note} onChange={setNote} placeholder={t('list.notePlaceholder')} />
      <Dropdown label={t('list.category')} value={category} valueLabel={category} onChange={setCategory}
        options={(cats.data ?? [entry.category]).map((x) => [x, x] as [string, string])} />
      <OnlyAtPicker key={`${entry.id}-${entry.chain_id}-${entry.product_id}`} entry={entry} productName={p ? [p.brand, p.name].filter(Boolean).join(' ') : null} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button kind="danger" icon="trash" label={t('common.delete')} style={{ flex: 1 }} onPress={() => { onRemove(entry); onClose(); }} />
        <Button icon="check" label={t('list.saveNote')} style={{ flex: 1.3 }} disabled={save.isPending} onPress={() => save.mutate()} />
      </View>
    </Sheet>
  );
}
