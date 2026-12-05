import { accents, dark, filterChains, filterStores, radii, tidyTags, type Aisle, type Position, type StoreShow, type Brand, type Chain, type ChainKind, type Placement, type StoreRule } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PanResponder, Pressable, ScrollView, View } from 'react-native';
import { api } from './api';
import { ToggleChip } from './CatalogFilters';
import { CatalogPicker } from './CatalogPicker';
import { dropIndex, moveTo, type RowBox } from './dragOrder';
import { useNav } from './nav';
import { SwipeRow, swipeColours } from './SwipeRow';
import { BackHeader, Button, Card, Check, Choice, Empty, Field, Glyph, IconButton, Note, s, SectionTitle, Segmented, Sheet, Text } from './ui';

/** All chains with their branches, and stores without a chain. */
export function StoresScreen() {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const lists = useQuery({ queryKey: ['lists'], queryFn: api.lists });
  const refresh = () => qc.invalidateQueries();
  const addChain = useMutation({ mutationFn: api.createChain, onSuccess: refresh });
  const addStore = useMutation({ mutationFn: api.createStore, onSuccess: refresh });
  const restore = useMutation({ mutationFn: api.restoreBuiltinChains, onSuccess: refresh });
  const [chainName, setChainName] = useState('');
  // Search and filter (#97). "Nearby" asks for the position once; it stays on the phone.
  const [q, setQ] = useState('');
  const [show, setShow] = useState<StoreShow>('all');
  const [here, setHere] = useState<Position | null>(null);
  const [locating, setLocating] = useState(false);
  const [locFailed, setLocFailed] = useState(false);
  const pick = (v: StoreShow) => {
    setShow(v);
    if (v !== 'nearby' || here) return;
    setLocating(true); setLocFailed(false);
    (async () => {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      if (!granted) throw new Error('denied');
      const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setHere(p.coords);
    })().catch(() => setLocFailed(true)).finally(() => setLocating(false));
  };
  const filter = { q, show, here };
  const chains = filterChains(data.data?.chains ?? [], filter);
  const ownStores = filterStores(data.data?.stores ?? [], filter);
  const filtering = !!q.trim() || show !== 'all';

  return (
    <View style={s.screen}>
      <BackHeader title={t('stores.title')} kicker={t('stores.kicker')} />
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Text style={s.muted}>{t('stores.hint')}</Text>
        {data.data?.chains.some((c) => c.builtin_key) && <Text style={s.muted}>{t('stores.builtinHint')}</Text>}
        <Field value={q} onChange={setQ} placeholder={t('stores.searchStores')} />
        <Choice value={show} onChange={pick}
          options={(['all', 'mine', 'builtin', 'nearby'] as const).map((k) => [k, t(`stores.show.${k}`)] as [StoreShow, string])} />
        {show === 'nearby' && locating && <Text style={s.muted}>{t('stores.locating')}</Text>}
        {show === 'nearby' && locFailed && <Note tone="rose">{t('stores.locationFailed')}</Note>}
        {filtering && data.data && !chains.length && !ownStores.length && !locating && <Empty>{t('stores.noMatch')}</Empty>}
        {byKind(chains).map(([kind, chains]) => [
          <SectionTitle key={kind}>{t(`stores.kind.${kind}`)}</SectionTitle>,
          ...chains.map((c) => (
          <Card key={c.id} style={{ borderTopWidth: 3, borderTopColor: accents[c.colour], gap: 0, paddingVertical: 4 }}>
            <Row title={c.name} sub={t('stores.chainAisles')} onPress={() => nav.go({ name: 'chain', id: c.id })} />
            {c.stores.map((st) => (
              <Row key={st.id} title={st.name} first={false} pin={st.latitude != null}
                sub={st.own_aisles ? t('stores.ownAisles') : t('stores.followsChain', { chain: c.name })} onPress={() => nav.go({ name: 'store', id: st.id })} />
            ))}
            <AddRow placeholder={t('stores.newBranch')} onAdd={(name) => addStore.mutate({ name, chain_id: c.id })} />
          </Card>
          )),
        ])}
        {!!ownStores.length && (
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            {ownStores.map((st, n) => (
              <Row key={st.id} first={n === 0} title={st.name} sub={t('stores.ownAisles')} pin={st.latitude != null} onPress={() => nav.go({ name: 'store', id: st.id })} />
            ))}
          </Card>
        )}
        <Button kind="outline" label={t('stores.manageBrands')} onPress={() => nav.go({ name: 'brands' })} />
        <Button kind="outline" label={t('stores.restoreBuiltin')} disabled={restore.isPending} onPress={() => restore.mutate()} />
        {restore.data && <Text style={s.muted}>{t('stores.restoredBuiltin', { n: restore.data.added })}</Text>}
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
          <Field value={chainName} onChange={setChainName} placeholder={t('stores.newChain')} />
          <Button label={t('list.add')} disabled={!chainName.trim()} onPress={() => { addChain.mutate(chainName.trim()); setChainName(''); }} />
        </View>
        {lists.data && data.data && (
          <>
            <SectionTitle>{t('stores.useStores')}</SectionTitle>
            {lists.data.map((li) => <ListStores key={li.id} listId={li.id} name={li.name} />)}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const KINDS: ChainKind[] = ['supermarket', 'discounter', 'convenience', 'department', 'drugstore', 'diy', 'online', 'specialty'];

/** Chains grouped by kind, supermarkets first; chains with branches first within a group. */
function byKind(chains: Chain[]): [ChainKind, Chain[]][] {
  return KINDS.map((k) => [k, chains.filter((c) => c.kind === k).sort((a, b) => Number(!a.stores.length) - Number(!b.stores.length) || a.name.localeCompare(b.name))] as [ChainKind, Chain[]])
    .filter(([, cs]) => cs.length);
}

/** Which stores a list is shopped at. */
function ListStores({ listId, name }: { listId: number; name: string }) {
  const qc = useQueryClient();
  const all = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const detail = useQuery({ queryKey: ['list', listId, undefined], queryFn: () => api.list(listId) });
  const set = useMutation({ mutationFn: (ids: number[]) => api.setListStores(listId, ids), onSuccess: () => qc.invalidateQueries() });
  const stores = [...(all.data?.chains.flatMap((c) => c.stores) ?? []), ...(all.data?.stores ?? [])];
  const on = new Set(detail.data?.stores.map((x) => x.id));
  return (
    <Card style={{ gap: 8 }}>
      <Text style={{ fontWeight: '700' }}>{name}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {stores.map((st) => {
          const sel = on.has(st.id);
          return (
            <Pressable key={st.id} accessibilityRole="checkbox" accessibilityState={{ checked: sel }}
              onPress={() => set.mutate(sel ? [...on].filter((x) => x !== st.id) : [...on, st.id])}
              style={{ height: 34, paddingHorizontal: 10, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: sel ? accents.mint : dark.ground, borderWidth: 1, borderColor: sel ? accents.mint : dark.lineStrong }}>
              <Text style={{ color: sel ? dark.ink : dark.text, fontWeight: '600', fontSize: 13 }}>{st.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </Card>
  );
}

function Row({ title, sub, onPress, first = true, pin }: { title: string; sub: string; onPress: () => void; first?: boolean; pin?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [s.row, { minHeight: 56, borderTopWidth: first ? 0 : 1, borderColor: dark.line, opacity: pressed ? 0.7 : 1 }]}>
      <View style={{ flex: 1 }}>
        <Text style={s.text}>{title}</Text>
        <Text style={s.muted}>{sub}</Text>
      </View>
      {pin && <Glyph name="pin" size={16} color={accents.mint} />}
      <Glyph name="next" size={18} color={dark.muted} />
    </Pressable>
  );
}

function AddRow({ placeholder, onAdd }: { placeholder: string; onAdd: (name: string) => void }) {
  const [v, setV] = useState('');
  const { t } = useTranslation();
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', paddingVertical: 10, borderTopWidth: 1, borderColor: dark.line }}>
      <Field value={v} onChange={setV} placeholder={placeholder} onSubmit={() => { if (v.trim()) { onAdd(v.trim()); setV(''); } }} />
      <Button label={t('list.add')} disabled={!v.trim()} onPress={() => { onAdd(v.trim()); setV(''); }} />
    </View>
  );
}

/** One aisle in the editor: its number, name and categories, and the handle to drag it by. */
function AisleRow({ aisle: a, n, onOpen, onUp, onDown, onHold, grip, lifted }: {
  aisle: Aisle; n: number; onOpen?: () => void; onUp?: () => void; onDown?: () => void; onHold?: () => void; grip?: Grip; lifted?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View style={[s.row, { minHeight: 56, borderTopWidth: n && !lifted ? 1 : 0, borderColor: dark.line }]}>
      <Text style={{ color: dark.faint, width: 22 }}>{n + 1}</Text>
      <Pressable onPress={onOpen} onLongPress={onHold} delayLongPress={350} style={{ flex: 1 }} accessibilityRole="button">
        <Text style={s.text}>{a.name}</Text>
        <Text style={s.muted} numberOfLines={1}>{[...a.categories, ...(a.tags ?? []).map((x) => `#${x}`)].join(', ') || t('stores.tapToAdd')}</Text>
      </Pressable>
      <DragHandle label={t('stores.dragHandle', { name: a.name })} lifted={lifted} grip={grip} onUp={onUp} onDown={onDown} />
    </View>
  );
}

/**
 * The grip on the right of a section (#269): press it and drag at once, no hold needed. Up and down stay
 * as accessibility actions, for TalkBack and the keyboard.
 */
function DragHandle({ label, lifted, grip, onUp, onDown }: {
  label: string; lifted?: boolean; grip?: Grip; onUp?: () => void; onDown?: () => void;
}) {
  const { t } = useTranslation();
  const latest = useRef(grip);
  useEffect(() => { latest.current = grip; });
  // The handle answers the touch itself, so the drag starts on the first move; finger and mouse alike.
  // eslint-disable-next-line react-hooks/refs -- the handlers read the ref only during a gesture, never while rendering
  const [pan] = useState(() => PanResponder.create({
    onStartShouldSetPanResponder: () => !!latest.current,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => latest.current?.start(),
    onPanResponderMove: (_e, g) => latest.current?.move(g.dy),
    onPanResponderRelease: (_e, g) => latest.current?.end(g.dy),
    onPanResponderTerminate: () => latest.current?.cancel(),
  }));
  const dot = { width: 4, height: 4, borderRadius: 2, backgroundColor: lifted ? accents.mint : dark.muted };
  return (
    <View {...(grip ? pan.panHandlers : {})} accessible accessibilityRole="adjustable" accessibilityLabel={label}
      accessibilityActions={[{ name: 'increment', label: t('stores.up') }, { name: 'decrement', label: t('stores.down') }]}
      onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'increment' ? onUp?.() : onDown?.())}
      style={{ width: 44, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radii.button,
        backgroundColor: lifted ? dark.ground : 'transparent', cursor: 'grab', userSelect: 'none', touchAction: 'none' } as object}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {[0, 1].map((c) => <View key={c} style={{ gap: 4 }}>{[0, 1, 2].map((r) => <View key={r} style={dot} />)}</View>)}
      </View>
    </View>
  );
}

/** What a handle tells the list while it is dragged. */
type Grip = { start: () => void; move: (dy: number) => void; end: (dy: number) => void; cancel: () => void };

/** The held aisle, drawn over the list where the finger has it, and a line where it will land. */
function DragGhost({ aisles, drag, box }: { aisles: Aisle[]; drag: { from: number; dy: number }; box: (i: number) => RowBox | undefined }) {
  const own = box(drag.from);
  if (!own) return null;
  const boxes = aisles.map((_a, i) => box(i));
  const to = dropIndex(boxes, drag.from, drag.dy);
  const target = boxes[to];
  const lineY = !target || to === drag.from ? null : to < drag.from ? target.y : target.y + target.height;
  return (
    <>
      {lineY !== null && <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: lineY - 1, height: 3, borderRadius: 2, backgroundColor: accents.mint }} />}
      <View pointerEvents="none" style={{ position: 'absolute', left: -6, right: -6, top: own.y + drag.dy, paddingHorizontal: 6, borderRadius: radii.button,
        backgroundColor: dark.surface, borderWidth: 1.5, borderColor: accents.mint, elevation: 6 }}>
        <AisleRow aisle={aisles[drag.from]} n={drag.from} lifted />
      </View>
    </>
  );
}

/** The parts of a chain's or branch's page, one tab each (#271), so nothing hides at the bottom of a long page. */
type StoreTab = 'sections' | 'items' | 'sold' | 'settings';

function StoreTabs({ tab, onChange, items }: { tab: StoreTab; onChange: (t: StoreTab) => void; items: number }) {
  const { t } = useTranslation();
  return (
    <Segmented value={tab} onChange={onChange} style={{ marginTop: 12 }}
      options={[['sections', t('stores.tabSections')], ['items', t('stores.tabItems'), items || undefined], ['sold', t('stores.tabSold')], ['settings', t('stores.tabSettings')]]} />
  );
}

/** A chain's aisles, which every branch follows unless it has its own. */
export function ChainScreen({ id }: { id: number }) {
  const { t } = useTranslation();
  const nav = useNav();
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const aisles = useQuery({ queryKey: ['chain-aisles', id], queryFn: () => api.chainAisles(id) });
  const chain = chains.data?.chains.find((c) => c.id === id);
  const [tab, setTab] = useState<StoreTab>('sections');
  const [dragging, setDragging] = useState(false); // the page holds still while an aisle is dragged
  return (
    <View style={s.screen}>
      <BackHeader title={chain?.name ?? '…'} kicker={t('stores.chainKicker')}>
        <StoreTabs tab={tab} onChange={setTab} items={aisles.data?.placements.length ?? 0} />
      </BackHeader>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" scrollEnabled={!dragging}>
        {tab === 'sections' && (
          <>
            <Text style={s.muted}>{t('stores.chainHint')}</Text>
            {aisles.data && <AislesEditor owner={{ chain_id: id }} aisles={aisles.data.aisles} onDragging={setDragging} />}
          </>
        )}
        {tab === 'items' && aisles.data && <Placements owner={{ chain_id: id }} aisles={aisles.data.aisles} placements={aisles.data.placements} inherited={[]} />}
        {tab === 'sold' && chain && (
          <>
            <OnlyHereCard chainId={id} />
            <NotSold chain={chain} />
          </>
        )}
        {tab === 'settings' && chain && (
          <>
            <SectionTitle>{t('stores.branches')}</SectionTitle>
            <Card style={{ gap: 0, paddingVertical: 4 }}>
              {chain.stores.map((st, n) => (
                <Row key={st.id} title={st.name} first={n === 0} pin={st.latitude != null}
                  sub={st.own_aisles ? t('stores.ownAisles') : t('stores.followsChain', { chain: chain.name })} onPress={() => nav.go({ name: 'store', id: st.id })} />
              ))}
              {!chain.stores.length && <Text style={[s.muted, { paddingVertical: 12 }]}>{t('stores.noBranches')}</Text>}
            </Card>
            <ChainWebsite chain={chain} />
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** One branch (mockup "Sort"): its walking order, items in other sections, where things are sold, and its place. */
export function StoreScreen({ id }: { id: number }) {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const store = useQuery({ queryKey: ['store', id], queryFn: () => api.store(id) });
  const refresh = () => qc.invalidateQueries();
  const customise = useMutation({ mutationFn: () => api.customiseStore(id), onSuccess: refresh });
  const inherit = useMutation({ mutationFn: () => api.inheritStore(id), onSuccess: refresh });
  const [locating, setLocating] = useState<'idle' | 'busy' | 'failed'>('idle');
  const locate = async () => {
    setLocating('busy');
    try {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      if (!granted) { setLocating('failed'); return; }
      const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      await api.updateStore(id, { latitude: p.coords.latitude, longitude: p.coords.longitude });
      setLocating('idle');
      refresh();
    } catch {
      setLocating('failed');
    }
  };
  const clearLocation = useMutation({ mutationFn: () => api.updateStore(id, { latitude: null, longitude: null }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api.deleteStore(id), onSuccess: () => { refresh(); nav.back(); } });
  const st = store.data;
  const own = st?.aisles_from === 'store';
  const [tab, setTab] = useState<StoreTab>('sections');
  const [dragging, setDragging] = useState(false); // the page holds still while an aisle is dragged

  return (
    <View style={s.screen}>
      <BackHeader title={st?.label ?? '…'} kicker={st ? (own ? t('stores.ownAisles') : t('stores.followsChain', { chain: st.chain_name })) : undefined}>
        <StoreTabs tab={tab} onChange={setTab} items={st?.placements.length ?? 0} />
      </BackHeader>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" scrollEnabled={!dragging}>
        {st && tab === 'sections' && (
          <>
            {st.chain_id ? (
              <Card style={{ gap: 8 }}>
                <Text style={s.muted}>{own ? t('stores.ownHint', { chain: st.chain_name }) : t('stores.followHint', { chain: st.chain_name })}</Text>
                {!own && <Button kind="outline" small label={t('stores.editChain', { chain: st.chain_name })} onPress={() => nav.go({ name: 'chain', id: st.chain_id! })} />}
                <Button kind="outline" small label={own ? t('stores.inherit') : t('stores.customise')} onPress={() => (own ? inherit.mutate() : customise.mutate())} />
              </Card>
            ) : <Text style={s.muted}>{t('stores.orderIntro')}</Text>}
            {own ? <AislesEditor owner={{ store_id: id }} aisles={st.aisles} onDragging={setDragging} /> : (
              <Card style={{ gap: 0, paddingVertical: 4 }}>
                {st.aisles.map((a, n) => (
                  <View key={a.id} style={[s.row, { minHeight: 52, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
                    <Text style={{ color: dark.faint, width: 22 }}>{n + 1}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={s.text}>{a.name}</Text>
                      <Text style={s.muted} numberOfLines={1}>{a.categories.join(', ')}</Text>
                    </View>
                  </View>
                ))}
                {st.aisles.length === 0 && <Text style={[s.muted, { paddingVertical: 12 }]}>{t('stores.noAisles')}</Text>}
              </Card>
            )}
          </>
        )}
        {st && tab === 'items' && (
          <Placements owner={{ store_id: id }} aisles={st.aisles} placements={st.placements} inherited={st.chain_placements} chainName={st.chain_name} />
        )}
        {st && tab === 'sold' && (
          <>
            <OnlyHereCard storeId={id} chainName={st.chain_name} />
            <BranchRules storeId={id} chainName={st.chain_name} />
          </>
        )}
        {st && tab === 'settings' && (
          <>
            <Card style={{ gap: 0, paddingVertical: 4 }}>
              <Check label={t('stores.pickHere')} value={st.latitude != null}
                sub={locating === 'failed' ? t('stores.locationFailed') : st.latitude != null ? t('stores.locationSet') : t('stores.noLocation')}
                onChange={(v) => (v ? locate() : clearLocation.mutate())} />
            </Card>
            {locating === 'busy' && <Note>{t('stores.locating')}</Note>}
            <AddressSearch storeId={id} address={st.address ?? null} />
            <Button kind="danger" icon="trash" label={t('stores.delete')} onPress={() => remove.mutate()} />
          </>
        )}
      </ScrollView>
    </View>
  );
}

type Owner = { chain_id: number } | { store_id: number };

/** The small heading over each part of a section's sheet. */
const small = { fontSize: 12, fontWeight: '700' as const, letterSpacing: 1, color: dark.muted };

/**
 * Press an aisle's handle (or hold its row) and drag it up or down to put it in a new place; TalkBack moves
 * it with the handle's up and down actions. The page stops scrolling while a row is held.
 */
function useAisleDrag(count: number, onDrop: (from: number, to: number) => void, onDragging?: (on: boolean) => void) {
  const boxes = useRef<(RowBox | undefined)[]>([]);
  const [drag, setDrag] = useState<{ from: number; dy: number } | null>(null);
  const dragRef = useRef<{ from: number; moved: boolean; by: 'row' | 'handle' } | null>(null);
  const latest = useRef({ onDrop, onDragging, count });
  useEffect(() => { latest.current = { onDrop, onDragging, count }; });
  const stop = () => { dragRef.current = null; setDrag(null); latest.current.onDragging?.(false); };
  const follow = (dy: number) => { const d = dragRef.current; if (d) setDrag({ from: d.from, dy }); };
  const drop = (dy: number) => {
    const d = dragRef.current;
    if (d) {
      const to = dropIndex(boxes.current.slice(0, latest.current.count), d.from, dy);
      if (to !== d.from) latest.current.onDrop(d.from, to);
    }
    stop();
  };
  const hold = (i: number, by: 'row' | 'handle') => { dragRef.current = { from: i, moved: false, by }; setDrag({ from: i, dy: 0 }); latest.current.onDragging?.(true); };
  // eslint-disable-next-line react-hooks/refs -- the handlers read the refs only during a gesture, never while rendering
  const [pan] = useState(() => PanResponder.create({
    // Once a row is held, the card takes the moves before the row, its swipe or the page can.
    // A handle keeps its own drag (Grip), so the card leaves that one alone.
    onMoveShouldSetPanResponderCapture: () => dragRef.current?.by === 'row',
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { if (dragRef.current) dragRef.current.moved = true; },
    onPanResponderMove: (_e, g) => follow(g.dy),
    onPanResponderRelease: (_e, g) => drop(g.dy),
    onPanResponderTerminate: stop,
  }));
  // Let go without moving: the row goes back to normal. The touch end reaches the card whoever holds the touch.
  const letGo = () => { const d = dragRef.current; if (d && d.by === 'row' && !d.moved) stop(); };
  return {
    drag,
    card: { ...pan.panHandlers, onTouchEnd: letGo, onTouchCancel: letGo },
    measure: (i: number) => (e: { nativeEvent: { layout: RowBox } }) => { boxes.current[i] = { y: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height }; },
    box: (i: number) => boxes.current[i],
    hold: (i: number) => hold(i, 'row'),
    grip: (i: number): Grip => ({ start: () => hold(i, 'handle'), move: follow, end: drop, cancel: stop }),
  };
}

function AislesEditor({ owner, aisles: given, onDragging }: { owner: Owner; aisles: Aisle[]; onDragging?: (on: boolean) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries();
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const [open, setOpen] = useState<Aisle | null>(null);
  const [name, setName] = useState('');
  // The new order shows at once, until the server's answer brings the aisles again.
  const [moved, setMoved] = useState<{ for: Aisle[]; ids: number[] } | null>(null);
  const aisles = moved && moved.for === given ? moved.ids.flatMap((aid) => given.find((a) => a.id === aid) ?? []) : given;
  const order = useMutation({ mutationFn: (ids: number[]) => api.orderAisles(ids), onSuccess: refresh, onError: () => setMoved(null) });
  const drag = useAisleDrag(aisles.length, (from, to) => {
    const ids = moveTo(aisles.map((a) => a.id), from, to);
    setMoved({ for: given, ids });
    order.mutate(ids);
  }, onDragging);
  const create = useMutation({ mutationFn: () => api.createAisle({ ...owner, name: name.trim() }), onSuccess: () => { setName(''); refresh(); } });
  const update = useMutation({ mutationFn: ({ id, ...a }: { id: number; categories?: string[]; tags?: string[] }) => api.updateAisle(id, a), onSuccess: (a) => { setOpen(a); refresh(); } });
  // The household's item tags (#270): a section can hold them as well as categories.
  const types = useQuery({ queryKey: ['types', ''], queryFn: () => api.types('') });
  const allTags = tidyTags([...(types.data ?? []).flatMap((x) => x.tags ?? []), ...aisles.flatMap((a) => a.tags ?? [])]).sort((a, b) => a.localeCompare(b));
  const tagsUsed = new Set(aisles.flatMap((a) => (a.tags ?? []).map((x) => x.toLowerCase())));
  const remove = useMutation({ mutationFn: (aid: number) => api.deleteAisle(aid), onSuccess: () => { setOpen(null); refresh(); } });
  const move = (i: number, d: -1 | 1) => {
    const ids = aisles.map((a) => a.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    order.mutate(ids);
  };
  const used = new Set(aisles.flatMap((a) => a.categories));

  return (
    <>
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        <View {...drag.card}>
          {aisles.map((a, i) => (
            <View key={a.id} onLayout={drag.measure(i)} style={{ opacity: drag.drag?.from === i ? 0.3 : 1 }}>
              <SwipeRow left={{ label: t('stores.deleteAisle'), glyph: 'trash', colour: swipeColours.remove, run: () => setOpen(a) }}>
                <AisleRow aisle={a} n={i} onOpen={() => setOpen(a)} onUp={() => move(i, -1)} onDown={() => move(i, 1)}
                  onHold={() => drag.hold(i)} grip={drag.grip(i)} />
              </SwipeRow>
            </View>
          ))}
          {drag.drag && <DragGhost aisles={aisles} drag={drag.drag} box={drag.box} />}
        </View>
        {aisles.length === 0 && <Text style={[s.muted, { paddingVertical: 12 }]}>{t('stores.noAisles')}</Text>}
      </Card>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
        <Field value={name} onChange={setName} placeholder={t('stores.newAisle')} onSubmit={() => name.trim() && create.mutate()} />
        <Button label={t('list.add')} disabled={!name.trim()} onPress={() => create.mutate()} />
      </View>
      <Sheet open={!!open} onClose={() => setOpen(null)}>
        {open && (
          <>
            <Text style={s.h2}>{open.name}</Text>
            <Text style={small}>{t('stores.sectionCategories').toUpperCase()}</Text>
            <Text style={s.muted}>{t('stores.categoriesHint')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {(cats.data ?? []).map((c) => {
                const sel = open.categories.includes(c);
                const elsewhere = !sel && used.has(c);
                return (
                  <Pressable key={c} accessibilityRole="checkbox" accessibilityState={{ checked: sel }}
                    onPress={() => update.mutate({ id: open.id, categories: sel ? open.categories.filter((x) => x !== c) : [...open.categories, c] })}
                    style={{ height: 34, paddingHorizontal: 10, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: sel ? accents.mint : dark.ground, borderWidth: 1, borderColor: sel ? accents.mint : dark.lineStrong, opacity: elsewhere ? 0.55 : 1 }}>
                    <Text style={{ color: sel ? dark.ink : dark.text, fontWeight: '600', fontSize: 13 }}>{c}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={small}>{t('stores.sectionTags').toUpperCase()}</Text>
            <Text style={s.muted}>{allTags.length ? t('stores.tagsHint') : t('stores.noTags')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {allTags.map((tag) => {
                const have = open.tags ?? [];
                const sel = have.some((x) => x.toLowerCase() === tag.toLowerCase());
                const elsewhere = !sel && tagsUsed.has(tag.toLowerCase());
                return (
                  <View key={tag} style={{ opacity: elsewhere ? 0.55 : 1 }}>
                    <ToggleChip label={tag} on={sel} tone={accents.lilac}
                      onPress={() => update.mutate({ id: open.id, tags: sel ? have.filter((x) => x.toLowerCase() !== tag.toLowerCase()) : [...have, tag] })} />
                  </View>
                );
              })}
            </View>
            <Button kind="danger" icon="trash" label={t('stores.deleteAisle')} onPress={() => remove.mutate(open.id)} />
          </>
        )}
      </Sheet>
    </>
  );
}

function Placements({ owner, aisles, placements, inherited, chainName }: { owner: Owner; aisles: Aisle[]; placements: Placement[]; inherited: Placement[]; chainName?: string | null }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [items, setItems] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [aisle, setAisle] = useState<string | null>(null);
  // Several items at once, picked from the catalog (#96): each gets its own placement.
  const place = useMutation({
    mutationFn: () => Promise.all(items.map((item) => api.placeItem({ ...owner, item, aisle_name: aisle! }))),
    onSuccess: () => { setItems([]); qc.invalidateQueries(); },
  });
  const unplace = useMutation({ mutationFn: (pid: number) => api.unplaceItem(pid), onSuccess: () => qc.invalidateQueries() });
  const own = new Set(placements.map((p) => p.item));
  return (
    <>
      <SectionTitle>{t('stores.placed')}</SectionTitle>
      <Text style={s.muted}>{t('stores.placedHint')}</Text>
      {(placements.length > 0 || inherited.length > 0) && (
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          {placements.map((p, n) => (
            <SwipeRow key={p.id} left={{ label: t('common.delete'), glyph: 'trash', colour: swipeColours.remove, run: () => unplace.mutate(p.id) }}>
            <View style={[s.row, { minHeight: 48, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
              <Text style={[s.text, { flex: 1 }]}>{p.item}</Text>
              <Text style={{ color: dark.muted }}>{p.aisle_name}</Text>
              <IconButton glyph="close" label={t('common.delete')} size={32} onPress={() => unplace.mutate(p.id)} />
            </View>
            </SwipeRow>
          ))}
          {inherited.filter((p) => !own.has(p.item)).map((p) => (
            <View key={`c${p.id}`} style={[s.row, { minHeight: 48, borderTopWidth: 1, borderColor: dark.line }]}>
              <Text style={[s.text, { flex: 1, color: dark.muted }]}>{p.item}</Text>
              <Text style={{ color: dark.faint }}>{p.aisle_name} · {chainName}</Text>
            </View>
          ))}
        </Card>
      )}
      {aisles.length > 0 ? (
        <Card>
          <Button kind="quiet" icon="search" label={items.length ? items.join(', ') : t('stores.chooseItems')} onPress={() => setPicking(true)} />
          <Choice value={aisle} onChange={setAisle} options={aisles.map((a) => [a.name, a.name] as [string, string])} />
          <Button label={t('stores.place')} disabled={!items.length || !aisle} onPress={() => place.mutate()} />
        </Card>
      ) : <Empty>{t('stores.noAisles')}</Empty>}
      <CatalogPicker open={picking} onClose={() => setPicking(false)} multiple allowText title={t('stores.chooseItems')}
        onPick={(picked) => setItems([...new Set([...items, ...picked.map((x) => x.name)])])} />
    </>
  );
}

// Where items are sold (issue #21): only here, brands, categories not sold, never at a branch, address.

const ALCOHOL = ['en:alcoholic-beverages', 'en:beers', 'en:wines', 'en:spirits', 'en:ciders'];

/** "Alcohol" for en:alcoholic-beverages; the tag itself when there is no text for it. */
function useTagName() {
  const { t, i18n } = useTranslation();
  return (tag: string) => {
    const key = `stores.tag.${tag.replace(/^en:/, '')}`;
    return i18n.exists(key) ? t(key) : tag.replace(/^en:/, '').replace(/-/g, ' ');
  };
}

function ruleName(r: StoreRule, names: { brands: Map<number, string>; tag: (t: string) => string }): string {
  if (r.brand_id != null) return names.brands.get(r.brand_id) ?? '…';
  if (r.off_tag) return names.tag(r.off_tag);
  return r.item ?? '…';
}

/** What only this chain or branch has (a branch also shows its chain's). */
function OnlyHereCard({ chainId, storeId, chainName }: { chainId?: number; storeId?: number; chainName?: string | null }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const only = useQuery({
    queryKey: ['only-here', chainId ?? null, storeId ?? null],
    queryFn: () => (storeId != null ? api.storeOnly(storeId) : api.chainOnly(chainId!)),
  });
  const drop = useMutation({ mutationFn: (rid: number) => api.deleteRule(rid), onSuccess: () => qc.invalidateQueries() });
  const rows = only.data ?? [];
  return (
    <>
      <SectionTitle>{t('stores.onlyHere')}</SectionTitle>
      <Text style={s.muted}>{t('stores.onlyHereHint')}</Text>
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        {rows.map((o, n) => (
          <SwipeRow key={`${o.kind}-${o.id ?? o.name}-${o.rule_id}`} left={o.rule_id != null && (storeId == null || o.at === 'store')
            ? { label: t('stores.remove'), glyph: 'trash', colour: swipeColours.remove, run: () => drop.mutate(o.rule_id!) } : undefined}>
          <View style={[s.row, { minHeight: 48, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={s.text}>{o.name}</Text>
              <Text style={s.muted}>
                {[o.kind === 'brand' ? t('stores.brand') : o.brand, storeId != null && o.at === 'chain' && chainName ? t('stores.fromChain', { chain: chainName }) : null]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
            {o.rule_id != null && (storeId == null || o.at === 'store') && (
              <IconButton glyph="close" label={t('stores.remove')} size={32} onPress={() => drop.mutate(o.rule_id!)} />
            )}
          </View>
          </SwipeRow>
        ))}
        {only.isSuccess && rows.length === 0 && <Text style={[s.muted, { paddingVertical: 12 }]}>{t('stores.onlyHereEmpty')}</Text>}
        {chainId != null && <BrandHereRow chainId={chainId} />}
      </Card>
    </>
  );
}

/** Add a brand sold only at this chain (made if it is new). */
function BrandHereRow({ chainId }: { chainId: number }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const brands = useQuery({ queryKey: ['brands'], queryFn: api.brands });
  const add = useMutation({
    mutationFn: async (name: string) => {
      const b = brands.data?.find((x) => x.name.toLowerCase() === name.toLowerCase()) ?? (await api.createBrand(name));
      return api.updateBrand(b.id, { chain_ids: [...new Set([...b.chain_ids, chainId])] });
    },
    onSuccess: () => qc.invalidateQueries(),
  });
  return <AddRow placeholder={t('stores.addBrandHere')} onAdd={(name) => add.mutate(name)} />;
}

/** The chain's website and the categories it doesn't sell; every branch follows them. */
/** Categories a chain doesn't sell (alcohol at Migros); every branch follows. */
function NotSold({ chain }: { chain: Chain }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const tag = useTagName();
  const rules = useQuery({ queryKey: ['rules', 'chain', chain.id], queryFn: () => api.rules({ chain_id: chain.id }) });
  const refresh = () => qc.invalidateQueries();
  const drop = useMutation({ mutationFn: (rid: number) => api.deleteRule(rid), onSuccess: refresh });
  const noAlcohol = useMutation({
    mutationFn: async () => {
      for (const off_tag of ALCOHOL) await api.addRule({ chain_id: chain.id, kind: 'never', off_tag });
    },
    onSuccess: refresh,
  });
  const never = (rules.data ?? []).filter((r) => r.kind === 'never');
  const hasAlcohol = never.some((r) => r.off_tag && ALCOHOL.includes(r.off_tag));
  return (
    <>
      <SectionTitle>{t('stores.notSold')}</SectionTitle>
      <Text style={s.muted}>{t('stores.notSoldHint')}</Text>
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        {never.map((r, n) => (
          <SwipeRow key={r.id} left={{ label: t('stores.remove'), glyph: 'trash', colour: swipeColours.remove, run: () => drop.mutate(r.id) }}>
          <View style={[s.row, { minHeight: 48, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
            <Text style={[s.text, { flex: 1 }]}>{ruleName(r, { brands: new Map(), tag })}</Text>
            <IconButton glyph="close" label={t('stores.remove')} size={32} onPress={() => drop.mutate(r.id)} />
          </View>
          </SwipeRow>
        ))}
        {!hasAlcohol && (
          <Pressable onPress={() => noAlcohol.mutate()} style={[s.row, { minHeight: 48, borderTopWidth: never.length ? 1 : 0, borderColor: dark.line }]}>
            <Text style={{ color: accents.mint, fontWeight: '600' }}>{t('stores.addAlcohol')}</Text>
          </Pressable>
        )}
      </Card>
    </>
  );
}

/** The chain's shop on the web, for the list's link-out. */
function ChainWebsite({ chain }: { chain: Chain }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [website, setWebsite] = useState(chain.website ?? '');
  const save = useMutation({ mutationFn: () => api.updateChain(chain.id, { website: website.trim() || null }), onSuccess: () => qc.invalidateQueries() });
  const valid = !website.trim() || website.trim().startsWith('https://');
  return (
    <>
      <SectionTitle>{t('stores.website')}</SectionTitle>
      <Field value={website} onChange={setWebsite} placeholder="https://" keyboard="url" hint={t('stores.websiteHint')} />
      <Button kind="outline" label={t('common.save')} disabled={!valid || website.trim() === (chain.website ?? '')} onPress={() => save.mutate()} />
    </>
  );
}

/** A branch's own "never here" and "out of stock today", with what it follows from its chain greyed. */
function BranchRules({ storeId, chainName }: { storeId: number; chainName?: string | null }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const tag = useTagName();
  const rules = useQuery({ queryKey: ['rules', 'store', storeId], queryFn: () => api.storeRules(storeId) });
  const brands = useQuery({ queryKey: ['brands'], queryFn: api.brands });
  const drop = useMutation({ mutationFn: (rid: number) => api.deleteRule(rid), onSuccess: () => qc.invalidateQueries() });
  const names = { brands: new Map((brands.data ?? []).map((b) => [b.id, b.name])), tag };
  const rows = (rules.data ?? []).filter((r) => r.kind !== 'only');
  if (!rows.length) return null;
  return (
    <>
      <SectionTitle>{t('stores.neverHere')}</SectionTitle>
      <Text style={s.muted}>{t('stores.neverHereHint')}</Text>
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        {rows.map((r, n) => {
          const inherited = r.from === 'chain';
          return (
            <SwipeRow key={r.id} left={inherited ? undefined : { label: t('stores.remove'), glyph: 'trash', colour: swipeColours.remove, run: () => drop.mutate(r.id) }}>
            <View style={[s.row, { minHeight: 48, borderTopWidth: n ? 1 : 0, borderColor: dark.line, opacity: inherited ? 0.6 : 1 }]}>
              <View style={{ flex: 1 }}>
                <Text style={s.text}>{ruleName(r, names)}</Text>
                <Text style={s.muted}>
                  {[r.kind === 'out_today' ? t('stores.outToday') : null, inherited && chainName ? t('stores.fromChain', { chain: chainName }) : null]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              {!inherited && <IconButton glyph="close" label={t('stores.remove')} size={32} onPress={() => drop.mutate(r.id)} />}
            </View>
            </SwipeRow>
          );
        })}
      </Card>
    </>
  );
}

/** Set a branch's location from its address, without standing in the shop. */
function AddressSearch({ storeId, address }: { storeId: number; address: string | null }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const search = useMutation({ mutationFn: () => api.addressSearch(q.trim()) });
  const pick = useMutation({
    mutationFn: (r: { label: string; latitude: number; longitude: number }) =>
      api.updateStore(storeId, { address: r.label, latitude: r.latitude, longitude: r.longitude }),
    onSuccess: () => { search.reset(); setQ(''); qc.invalidateQueries(); },
  });
  const res = search.data;
  return (
    <>
      <SectionTitle>{t('stores.address')}</SectionTitle>
      {!!address && <Text style={s.text}>{address}</Text>}
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
        <Field value={q} onChange={setQ} placeholder={t('stores.addressSearch')} onSubmit={() => q.trim().length >= 3 && search.mutate()} />
        <Button label={t('stores.search')} disabled={q.trim().length < 3 || search.isPending} onPress={() => search.mutate()} />
      </View>
      {res && !res.enabled && <Note tone="butter">{t('stores.addressOff')}</Note>}
      {res?.enabled && res.results.length === 0 && <Text style={s.muted}>{t('stores.addressNone')}</Text>}
      {!!res?.results.length && (
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          {res.results.map((r, n) => (
            <Pressable key={`${r.latitude},${r.longitude}`} onPress={() => pick.mutate(r)}
              style={({ pressed }) => [s.row, { minHeight: 48, borderTopWidth: n ? 1 : 0, borderColor: dark.line, opacity: pressed ? 0.7 : 1 }]}>
              <Glyph name="pin" size={16} color={accents.mint} />
              <Text style={[s.text, { flex: 1 }]} numberOfLines={2}>{r.label}</Text>
            </Pressable>
          ))}
        </Card>
      )}
      {pick.isSuccess && <Note>{t('stores.addressSet')}</Note>}
    </>
  );
}

/** Brands and the chains their products are sold at. */
export function BrandsScreen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const brands = useQuery({ queryKey: ['brands'], queryFn: api.brands });
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Brand | null>(null);
  const refresh = () => qc.invalidateQueries();
  const create = useMutation({ mutationFn: (name: string) => api.createBrand(name), onSuccess: refresh });
  const update = useMutation({
    mutationFn: ({ id, chain_ids }: { id: number; chain_ids: number[] }) => api.updateBrand(id, { chain_ids }),
    onSuccess: (b) => { setOpen(b); refresh(); },
  });
  const remove = useMutation({ mutationFn: (id: number) => api.deleteBrand(id), onSuccess: () => { setOpen(null); refresh(); } });
  const chainName = new Map((chains.data?.chains ?? []).map((c) => [c.id, c.name]));
  const shown = (brands.data ?? []).filter((b) => b.name.toLowerCase().includes(q.trim().toLowerCase()));
  shown.sort((a, b) => Number(!a.chain_ids.length) - Number(!b.chain_ids.length) || a.name.localeCompare(b.name));
  return (
    <View style={s.screen}>
      <BackHeader title={t('stores.brands')} kicker={t('stores.brandsKicker')} />
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Text style={s.muted}>{t('stores.brandsHint')}</Text>
        <Field value={q} onChange={setQ} placeholder={t('stores.brandsSearch')} />
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          {shown.map((b, n) => (
            <Row key={b.id} first={n === 0} title={b.name} onPress={() => setOpen(b)}
              sub={b.chain_ids.length ? b.chain_ids.map((id) => chainName.get(id) ?? '…').join(', ') : t('stores.anywhere')} />
          ))}
          <AddRow placeholder={t('stores.newBrand')} onAdd={(name) => create.mutate(name)} />
        </Card>
      </ScrollView>
      <Sheet open={!!open} onClose={() => setOpen(null)}>
        {open && (
          <>
            <Text style={s.h2}>{open.name}</Text>
            <Text style={s.muted}>{t('stores.soldAt')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {(chains.data?.chains ?? []).map((c) => {
                const on = open.chain_ids.includes(c.id);
                return (
                  <Pressable key={c.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                    onPress={() => update.mutate({ id: open.id, chain_ids: on ? open.chain_ids.filter((x) => x !== c.id) : [...open.chain_ids, c.id] })}
                    style={{ height: 36, paddingHorizontal: 12, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: on ? dark.text : dark.ground, borderWidth: 1, borderColor: on ? dark.text : dark.lineStrong }}>
                    <Text style={{ color: on ? dark.ink : dark.text, fontWeight: '600', fontSize: 13 }}>{c.name}</Text>
                  </Pressable>
                );
              })}
            </View>
            {open.chain_ids.length === 0 && <Note>{t('stores.anywhere')}</Note>}
            <Button kind="danger" icon="trash" label={t('stores.deleteBrand')} onPress={() => remove.mutate(open.id)} />
          </>
        )}
      </Sheet>
    </View>
  );
}
