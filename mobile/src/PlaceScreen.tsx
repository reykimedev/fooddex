import { accents, brand, categoryColour, categoryIcon, colourNames, dark, expiryColour, expiryKey, itemIcon, itemsWithin, radii, type Colour, type ListEntry, type StockItem } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { api } from './api';
import { SwipeRow, swipeColours } from './SwipeRow';
import { checkDue } from './HomeScreen';
import { itemColour, ItemSheetById } from './ItemScreen';
import { LooseForm } from './LooseForm';
import { useNav } from './nav';
import { batchSize, FillBehind } from './StockSheet';
import { storage } from './storage';
import { putOnList } from './toList';
import {
  BackHeader, Button, Card, Check, Chip, Choice, Empty, Field, Glyph, Icon, IconButton, s, SectionTitle, Sheet, Stepper, Text,
} from './ui';

const placeIcons = ['milk', 'snow', 'jar', 'wine', 'leaf', 'bottle', 'box', 'shelf', 'can', 'bread', 'pill', 'spray'];
const GROUP_KEY = 'fooddex.placeGroups';
const SORT_KEY = 'fooddex.placeSort';
const CLOSED_KEY = 'fooddex.placeClosed';
type Sort = 'expiry' | 'name' | 'amount' | 'newest';
const sorts: Sort[] = ['expiry', 'name', 'amount', 'newest'];

/** A setting for how places list their items, remembered on this device. */
function useRemembered<T extends string>(key: string, initial: T, valid: (v: string) => boolean): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => { storage.get(key).then((v) => { if (v !== null && valid(v)) setValue(v as T); }).catch(() => {}); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [value, (v) => { setValue(v); storage.set(key, v).catch(() => {}); }];
}

/** Soonest expiry first (no date last), A to Z, most first, or last added first. */
function sortStock(items: StockItem[], by: Sort): StockItem[] {
  const out = [...items];
  if (by === 'expiry') out.sort((a, b) => (a.days_left ?? 1e6) - (b.days_left ?? 1e6) || a.product_name.localeCompare(b.product_name));
  if (by === 'name') out.sort((a, b) => a.product_name.localeCompare(b.product_name));
  if (by === 'amount') out.sort((a, b) => b.quantity - a.quantity || a.product_name.localeCompare(b.product_name));
  if (by === 'newest') out.sort((a, b) => b.id - a.id);
  return out;
}

/** One row of small toggle chips. */
function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text style={{ fontSize: 12, color: dark.muted, width: 64 }}>{label}</Text>
      {options.map(([v, text]) => (
        <Pressable key={v} onPress={() => onChange(v)} accessibilityRole="radio" accessibilityState={{ selected: value === v }}
          style={{ height: 32, paddingHorizontal: 12, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: value === v ? dark.text : dark.surface }}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: value === v ? dark.ink : dark.muted }}>{text}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const boxIcons = ['box', 'snow', 'shelf', 'jar', 'basket', 'can', 'milk', 'bread', 'meat', 'fish', 'apple', 'pill'];

/** A place (Fridge) or a box inside one (Freezer drawer 2): what is in it, plus and minus, its label. */
export function PlaceScreen({ id }: { id: number }) {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const place = useQuery({ queryKey: ['place', id], queryFn: () => api.place(id), enabled: id > 0 });
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const refresh = () => qc.invalidateQueries();
  const [pulling, setPulling] = useState(false);
  const pull = () => { setPulling(true); void qc.invalidateQueries().finally(() => setPulling(false)); };
  // Taking the last one leaves the row at 0 and asks: on the shopping list, or out of here?
  const [usedUp, setUsedUp] = useState<{ item: StockItem; listed: ListEntry | null; stars?: number } | null>(null);
  const use = useMutation({
    mutationFn: (i: StockItem) => api.useStock(i.id, 1),
    onSuccess: (r, i) => { refresh(); if (i.quantity <= 1) setUsedUp({ item: i, listed: r.added_to_list, stars: r.suggest?.stars }); },
  });
  const minus = (i: StockItem) => (i.quantity > 0 ? use.mutate(i) : setUsedUp({ item: i, listed: null }));
  const [removing, setRemoving] = useState(false);
  // Removing waits a few seconds behind an undo bar (#80); a second removal or leaving the page removes at once.
  const [gone, setGone] = useState<Removal | null>(null);
  const goneRef = useRef(gone);
  useEffect(() => { goneRef.current = gone; }, [gone]);
  const startRemoval = (r: Removal) => {
    if (goneRef.current) void commitRemoval(goneRef.current);
    setGone(r);
  };
  useEffect(() => {
    if (!gone) return;
    const timer = setTimeout(() => { setGone(null); void commitRemoval(gone).finally(() => qc.invalidateQueries()); }, UNDO_MS);
    return () => clearTimeout(timer);
  }, [gone, qc]);
  useEffect(() => () => { if (goneRef.current) void commitRemoval(goneRef.current).finally(() => qc.invalidateQueries()); }, [qc]);
  const add = useMutation({
    mutationFn: (i: StockItem) => api.addStock({ product_id: i.product_id, place_id: i.place_id, quantity: 1, unit: i.unit, expires_on: i.expires_on }),
    onSuccess: refresh,
  });
  const [editing, setEditing] = useState(false);
  const [look, setLook] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<number> | null>(null); // stock rows chosen to move; null = not choosing
  const [moving, setMoving] = useState(false);
  const togglePick = (sid: number) => setPicked((o) => { const n = new Set(o ?? []); if (n.has(sid)) n.delete(sid); else n.add(sid); return n; });
  const [newBox, setNewBox] = useState(false);
  const [loose, setLoose] = useState(false); // adding fresh produce, without a code
  const [group, setGroup] = useRemembered<'category' | 'none'>(GROUP_KEY, 'category', (v) => v === 'category' || v === 'none');
  const [closedRaw, setClosedRaw] = useRemembered<string>(CLOSED_KEY, '[]', (v) => v.startsWith('['));
  const closed = new Set<string>(JSON.parse(closedRaw) as string[]);
  const toggleCat = (c: string) => { const n = new Set(closed); if (n.has(c)) n.delete(c); else n.add(c); setClosedRaw(JSON.stringify([...n])); };
  const [sort, setSort] = useRemembered<Sort>(SORT_KEY, 'expiry', (v) => (sorts as string[]).includes(v));

  if (id === 0) return <PlaceForm onDone={(newId) => nav.replace({ name: 'place', id: newId })} />;
  const p = place.data;
  if (!p) return <View style={s.screen}><BackHeader title="…" />{place.isError && <View style={s.content}><Empty>{t('common.error')}</Empty><Button small kind="quiet" label={t('place.retry')} disabled={pulling} onPress={pull} style={{ alignSelf: 'center' }} /></View>}</View>;
  if (editing) return <PlaceForm place={p} onDone={() => { setEditing(false); refresh(); }} />;

  const parent = places.data?.find((x) => x.id === p.parent_id);
  const inside = places.data?.filter((x) => x.parent_id === p.id) ?? [];
  const inBoxes = itemsWithin(p, places.data ?? []) - p.item_count;
  const hidden = new Set(gone?.items.map((i) => i.id) ?? []);
  const stock = p.stock.filter((i) => !hidden.has(i.id));
  const soon = stock.filter((i) => i.quantity > 0 && i.days_left !== null && i.days_left <= 3).length;
  const checked = p.last_checked_at ? ago(p.last_checked_at, t) : null;
  const kicker = [p.label_code ? t('place.labelled') : null, parent?.name].filter(Boolean).join(' · ');
  const grouped = group === 'category';
  const needle = q.trim().toLowerCase();
  const sorted = sortStock(stock, sort).filter((i) => !needle || `${i.product_name} ${i.category}`.toLowerCase().includes(needle));
  const groups = new Map<string, StockItem[]>();
  for (const i of sorted) groups.set(i.category, [...(groups.get(i.category) ?? []), i]);
  const cats = [...groups].sort(([a], [b]) => a.localeCompare(b));
  const row = (i: StockItem, n: number) => {
    const c = accents[expiryColour(i.days_left)];
    const own = accents[itemColour(i)];
    const k = expiryKey(i.days_left);
    if (picked) {
      const on = picked.has(i.id);
      return (
        <Pressable key={i.id} onPress={() => togglePick(i.id)} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
          style={[s.row, { paddingVertical: 10, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
          <View style={{ width: 24, height: 24, borderRadius: 5, backgroundColor: on ? accents.mint : 'transparent', borderWidth: on ? 0 : 1.5, borderColor: dark.lineStrong, alignItems: 'center', justifyContent: 'center' }}>
            {on && <Glyph name="check" size={16} color={dark.ink} stroke={3} />}
          </View>
          <Icon name={itemIcon(i.icon, i.product_name, i.category)} size={22} color={own} />
          <Text style={[s.text, { flex: 1 }]} numberOfLines={1}>{i.product_name}</Text>
          <Text style={s.muted}>{`${i.quantity}${i.unit !== 'pcs' ? ` ${i.unit}` : ''}`}</Text>
        </Pressable>
      );
    }
    // On the phone: swipe right adds one, left uses one, far left removes the row (asks first).
    return (
      <SwipeRow key={i.id}
        right={{ label: t('place.swipeAdd'), glyph: 'plus', colour: swipeColours.add, run: () => add.mutate(i) }}
        left={i.quantity > 0 ? { label: t('place.swipeUse'), glyph: 'minus', colour: swipeColours.use, run: () => minus(i) } : undefined}
        longLeft={{ label: t('place.swipeRemove'), glyph: 'trash', colour: swipeColours.remove, run: () => { setPicked(new Set([i.id])); setRemoving(true); } }}>
      <View style={[s.row, { paddingVertical: 10, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
        {/* The icon opens its look (icon, colour); the name opens the item; holding the name starts moving. */}
        <Pressable onPress={() => setLook(i.product_id)} accessibilityRole="button" accessibilityLabel={t('item.editLook')} hitSlop={4}
          style={{ width: 40, height: 40, borderRadius: radii.button, borderWidth: 1.5, borderColor: own, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
          <FillBehind percent={i.fill_percent} colour={own} />
          <Icon name={itemIcon(i.icon, i.product_name, i.category)} size={22} color={own} />
        </Pressable>
        <Pressable onPress={() => nav.go({ name: 'item', id: i.product_id })} onLongPress={() => setPicked(new Set([i.id]))} delayLongPress={350}
          style={[s.row, { flex: 1 }]} accessibilityRole="button">
          <View style={{ flex: 1 }}>
            <Text style={s.text} numberOfLines={1}>{i.product_name}</Text>
            {i.quantity <= 0 ? <Text style={s.muted}>{t('place.noneLeft')}</Text> : (
              /* Shown only: size and fill level are set on the item page (one tap target per row). */
              <Text style={[s.muted, k && i.days_left !== null && i.days_left <= 3 ? { color: c } : null]} numberOfLines={1}>
                {[k ? t(k.key, { count: k.count }) : t('place.noDate'), batchSize(i), i.fill_percent !== null ? t('stock.fillLeft', { percent: i.fill_percent }) : null, i.opened_on ? t('place.opened') : null].filter(Boolean).join(' · ')}
              </Text>
            )}
          </View>
        </Pressable>
        <Stepper value={i.quantity} unit={i.unit} onMinus={() => minus(i)} onPlus={() => add.mutate(i)} />
      </View>
      </SwipeRow>
    );
  };

  return (
    <View style={s.screen}>
      <BackHeader title={p.name} kicker={kicker || t(p.kind === 'box' ? 'place.box' : 'place.place')}
        right={<IconButton glyph="edit" label={t('place.edit')} onPress={() => setEditing(true)} />}>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          <Chip>{t('place.items', { count: p.item_count })}</Chip>
          {inBoxes > 0 && <Chip>{t('place.inBoxes', { count: inBoxes })}</Chip>}
          {soon > 0 && <Chip tone="mint">{t('place.nearExpiry', { count: soon })}</Chip>}
          {checked && <Chip>{t('place.checked', { when: checked })}</Chip>}
          {checkDue(p) && <Chip tone="butter">{t('home.checkDue')}</Chip>}
        </View>
      </BackHeader>
      <ScrollView contentContainerStyle={[s.content, { paddingBottom: 96 }]} refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} tintColor={accents.mint} />}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button kind="quiet" icon="plus" label={t('place.addLoose')} style={{ flex: 1 }} onPress={() => setLoose(true)} />
          {p.kind === 'place' && <Button kind="quiet" icon="plus" label={t('place.addBox')} style={{ flex: 1 }} onPress={() => setNewBox(true)} />}
        </View>

        <SectionTitle action={t('catalog.title')} onAction={() => nav.go({ name: 'catalog' })}>{t('place.inHere')}</SectionTitle>
        {stock.length > 8 && <Field value={q} onChange={setQ} placeholder={t('place.search', { count: stock.length })} />}
        {stock.length > 0 && (picked ? (
          <View style={{ gap: 8 }}>
            <View style={[s.row, { gap: 8 }]}>
              <Button small kind="quiet" label={t('common.cancel')} onPress={() => setPicked(null)} style={{ flex: 1 }} />
              <Button small kind="quiet" label={picked.size === sorted.length ? t('labels.none') : t('labels.all')} style={{ flex: 1 }}
                onPress={() => setPicked(picked.size === sorted.length ? new Set() : new Set(sorted.map((i) => i.id)))} />
            </View>
            <View style={[s.row, { gap: 8 }]}>
              <Button small kind="quiet" icon="trash" label={t('place.removeN', { count: picked.size })} disabled={!picked.size} onPress={() => setRemoving(true)} style={{ flex: 1 }} />
              <Button small label={t('place.moveN', { count: picked.size })} disabled={!picked.size} onPress={() => setMoving(true)} style={{ flex: 1 }} />
            </View>
          </View>
        ) : (
          <Button small kind="quiet" icon="next" label={t('place.moveItems')} onPress={() => setPicked(new Set())} />
        ))}
        {stock.length > 1 && (
          <View style={{ gap: 6 }}>
            {cats.length > 1 && <Chips label={t('place.group')} value={group} onChange={setGroup}
              options={[['category', t('place.byCategory')], ['none', t('place.allItems')]]} />}
            <Chips label={t('place.sort')} value={sort} onChange={setSort} options={sorts.map((x) => [x, t(`place.sort_${x}`)] as [Sort, string])} />
          </View>
        )}
        {stock.length > 0 && sorted.length === 0 && <Empty>{t('place.noMatch')}</Empty>}
        {stock.length > 0 ? (sorted.length === 0 ? null : grouped && cats.length > 1 ? cats.map(([cat, items]) => {
          const cc = accents[categoryColour(cat)];
          return (
            <View key={cat} style={{ gap: 8 }}>
              <Pressable onPress={() => toggleCat(cat)} hitSlop={6} accessibilityRole="button" accessibilityState={{ expanded: !closed.has(cat) || !!needle }}
                style={[s.row, { gap: 8, minHeight: 28 }]}>
                <Icon name={categoryIcon(cat)} size={16} color={cc} />
                <Text style={{ flex: 1, fontSize: 12, fontWeight: '700', letterSpacing: 1, color: dark.muted }}>{cat.toUpperCase()}</Text>
                <Text style={{ fontSize: 12, color: dark.faint }}>{items.length}</Text>
                <Glyph name={closed.has(cat) && !needle ? 'down' : 'up'} size={14} color={dark.faint} />
              </Pressable>
              {(!closed.has(cat) || !!needle) && <Card style={{ paddingVertical: 4, gap: 0, borderLeftWidth: 3, borderLeftColor: cc }}>{items.map(row)}</Card>}
            </View>
          );
        }) : <Card style={{ paddingVertical: 4, gap: 0 }}>{sorted.map(row)}</Card>
        ) : <Empty>{t(p.kind === 'box' ? 'place.emptyBox' : 'place.empty')}</Empty>}

        {p.kind === 'place' && (
          <>
            <SectionTitle>{t('place.boxes')}</SectionTitle>
            {inside.length === 0 && <Text style={s.muted}>{t('place.boxesHint')}</Text>}
            {inside.map((b) => (
              <Pressable key={b.id} onPress={() => nav.go({ name: 'place', id: b.id })} style={[s.card, s.row, { gap: 12 }]}>
                <Icon name={b.icon} color={accents[b.colour]} />
                <View style={{ flex: 1 }}>
                  <Text style={s.text}>{b.name}</Text>
                  <Text style={s.muted}>{t('place.items', { count: itemsWithin(b, places.data ?? []) })}{b.label_code ? ` · ${t('place.labelled')}` : ''}</Text>
                </View>
                <Glyph name="next" size={18} color={dark.muted} />
              </Pressable>
            ))}
            <Pressable onPress={() => setNewBox(true)} accessibilityRole="button"
              style={{ height: 52, borderRadius: radii.card, borderWidth: 1.5, borderStyle: 'dashed', borderColor: dark.lineStrong, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 }}>
              <Glyph name="plus" size={18} color={accents.mint} />
              <Text style={{ color: dark.text, fontSize: 15, fontWeight: '600' }}>{t('place.newBox')}</Text>
            </Pressable>
          </>
        )}

        {stock.length > 0 && (
          <Button kind="quiet" icon="clipboard" label={t('check.start', { place: p.name })} onPress={() => nav.go({ name: 'check', placeId: p.id })} />
        )}
      </ScrollView>
      {/* Scanning in is what a place page is mostly for: a round button in thumb reach (#185). */}
      {!picked && (
        <Pressable onPress={() => nav.go({ name: 'scan', mode: 'add', placeId: p.id })} accessibilityRole="button" accessibilityLabel={t('place.scanIn')}
          style={({ pressed }) => ({ position: 'absolute', right: 16, bottom: gone ? 76 : 16, width: 60, height: 60, borderRadius: 30, backgroundColor: dark.text,
            alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1, elevation: 4 })}>
          <Glyph name="scan" size={26} color={dark.ink} />
        </Pressable>
      )}
      {gone && (
        <View accessibilityLiveRegion="polite" style={{ position: 'absolute', left: 16, right: 16, bottom: 16, flexDirection: 'row', alignItems: 'center', gap: 10,
          paddingVertical: 10, paddingHorizontal: 14, borderRadius: radii.card, backgroundColor: dark.text }}>
          <Glyph name="trash" size={18} color={dark.ink} />
          <Text style={{ flex: 1, color: dark.ink, fontWeight: '600' }} numberOfLines={1}>
            {gone.items.length === 1 ? t('place.removedOne', { name: gone.items[0].product_name }) : t('place.removedN', { count: gone.items.length })}
          </Text>
          <Pressable onPress={() => setGone(null)} hitSlop={8} accessibilityRole="button">
            <Text style={{ color: brand.green, fontWeight: '700' }}>{t('common.undo')}</Text>
          </Pressable>
        </View>
      )}
      <ItemSheetById id={look} onClose={() => setLook(null)} />
      <Sheet open={moving} onClose={() => setMoving(false)}>
        {moving && picked && <MoveForm from={p} stockIds={[...picked]} onDone={(to) => { setMoving(false); setPicked(null); refresh(); if (to) nav.go({ name: 'place', id: to }); }} />}
      </Sheet>
      <Sheet open={removing} onClose={() => setRemoving(false)}>
        {removing && picked && (
          <RemoveForm place={p.name} items={p.stock.filter((i) => picked.has(i.id))} onDone={(r) => { setRemoving(false); if (r) { setPicked(null); startRemoval(r); } }} />
        )}
      </Sheet>
      <Sheet open={usedUp !== null} onClose={() => setUsedUp(null)}>
        {usedUp && <UsedUpForm item={usedUp.item} listed={usedUp.listed} stars={usedUp.stars} onDone={() => { setUsedUp(null); refresh(); }} />}
      </Sheet>
      <Sheet open={loose} onClose={() => setLoose(false)}>
        {loose && <LooseForm placeId={p.id} onDone={(added) => { setLoose(false); if (added) refresh(); }} />}
      </Sheet>
      <Sheet open={newBox} onClose={() => setNewBox(false)}>
        {newBox && <NewBoxForm parent={p} onDone={(boxId) => { setNewBox(false); if (boxId) nav.go({ name: 'place', id: boxId }); }} />}
      </Sheet>
    </View>
  );
}

/** A box inside a place (Freezer drawer 2, Top shelf): name, icon, colour. Opens the new box, ready to scan into or label. */
/** The last one is gone: put it on the shopping list, take it out of here, or keep it here at 0. Well rated (`stars`): the list comes first. */
function UsedUpForm({ item, listed, stars, onDone }: { item: StockItem; listed: ListEntry | null; stars?: number; onDone: () => void }) {
  const { t } = useTranslation();
  const toList = useMutation({ mutationFn: () => putOnList(item.product_id) });
  const remove = useMutation({ mutationFn: () => api.deleteStock(item.id), onSuccess: onDone });
  const onList = listed ?? toList.data ?? null;
  return (
    <>
      <Text style={s.h2}>{t('place.usedUp', { name: item.product_name })}</Text>
      <Text style={s.muted}>{onList ? t('place.usedUpListed', { name: onList.name }) : stars ? t('place.usedUpRated', { stars }) : t('place.usedUpHint')}</Text>
      {!onList && <Button icon="list" label={t('place.usedUpToList')} disabled={toList.isPending} onPress={() => toList.mutate()} />}
      <Button kind={onList ? 'primary' : 'quiet'} icon="trash" label={t('place.usedUpRemove')} disabled={remove.isPending} onPress={() => remove.mutate()} />
      <Button kind="quiet" label={t('place.usedUpKeep')} onPress={onDone} />
      {(toList.isError || remove.isError) && <Text style={{ color: accents.rose }}>{t('common.error')}</Text>}
    </>
  );
}

/** Chosen items to take out, and whether they go on the list: done once the undo bar is gone. */
interface Removal { items: StockItem[]; toList: boolean }
const UNDO_MS = 4000;

async function commitRemoval(r: Removal) {
  for (const i of r.items) await api.deleteStock(i.id);
  if (r.toList) for (const id of new Set(r.items.map((i) => i.product_id))) await putOnList(id);
}

/** Take the chosen items out of this place (eaten, thrown away, or a row at 0 nobody needs). */
function RemoveForm({ place, items, onDone }: { place: string; items: StockItem[]; onDone: (r: Removal | null) => void }) {
  const { t } = useTranslation();
  const [toList, setToList] = useState(false);
  return (
    <>
      <Text style={s.h2}>{t('place.removeTitle', { count: items.length, place })}</Text>
      <Text style={s.muted} numberOfLines={3}>{items.map((i) => i.product_name).join(', ')}</Text>
      <Text style={s.muted}>{t('place.removeHint')}</Text>
      <Check label={t('place.removeToList', { count: items.length })} value={toList} onChange={setToList} />
      <Button kind="danger" icon="trash" label={t('place.removeN', { count: items.length })} onPress={() => onDone({ items, toList })} />
      <Button kind="quiet" label={t('common.cancel')} onPress={() => onDone(null)} />
    </>
  );
}

/** Where to move some items: any place or box, or a new box in this place. */
export function MoveForm({ from, stockIds, onDone }: { from: { id: number; name: string; parent_id: number | null; colour: Colour }; stockIds: number[]; onDone: (to?: number) => void }) {
  const { t } = useTranslation();
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const [box, setBox] = useState('');
  const [open, setOpen] = useState(false); // go there after moving
  const move = useMutation({
    mutationFn: async (to: number) => { for (const sid of stockIds) await api.moveStock(sid, to); return to; },
    onSuccess: (to) => onDone(open ? to : undefined),
  });
  const newBox = useMutation({
    mutationFn: async () => {
      const home = from.parent_id ?? from.id;
      const b = await api.createPlace({ name: box.trim(), kind: 'box', parent_id: home, icon: 'box', colour: from.colour });
      for (const sid of stockIds) await api.moveStock(sid, b.id);
      return b.id;
    },
    onSuccess: (to) => onDone(open ? to : undefined),
  });
  const all = places.data ?? [];
  const busy = move.isPending || newBox.isPending;
  return (
    <ScrollView style={{ maxHeight: 560 }} contentContainerStyle={{ gap: 10 }} keyboardShouldPersistTaps="handled">
      <Text style={s.h2}>{t('place.moveTo', { count: stockIds.length })}</Text>
      <Card style={{ paddingVertical: 4, gap: 0 }}>
        {all.filter((x) => x.parent_id === null).flatMap((x) => [x, ...all.filter((b) => b.parent_id === x.id)]).map((x, n) => {
          const here = x.id === from.id;
          return (
            <Pressable key={x.id} disabled={here || busy} onPress={() => move.mutate(x.id)} accessibilityRole="button"
              style={[s.row, { minHeight: 48, gap: 10, paddingLeft: x.parent_id ? 28 : 0, borderTopWidth: n ? 1 : 0, borderColor: dark.line, opacity: here ? 0.45 : 1 }]}>
              <Icon name={x.icon} size={20} color={accents[x.colour]} />
              <Text style={[s.text, { flex: 1 }]}>{x.name}</Text>
              {here ? <Text style={s.muted}>{t('place.here')}</Text> : <Glyph name="next" size={16} color={dark.muted} />}
            </Pressable>
          );
        })}
      </Card>
      <Text style={{ fontSize: 12, color: dark.muted }}>{t('place.moveNewBox')}</Text>
      <View style={[s.row, { gap: 8 }]}>
        <Field value={box} onChange={setBox} placeholder={t('place.boxPlaceholder')} style={{ flex: 1 }} />
        <Button small label={t('place.createBox')} disabled={!box.trim() || busy} onPress={() => newBox.mutate()} />
      </View>
      <Check label={t('place.moveOpen')} value={open} onChange={setOpen} />
      {(move.isError || newBox.isError) && <Text style={{ color: accents.rose }}>{t('common.error')}</Text>}
    </ScrollView>
  );
}

function NewBoxForm({ parent, onDone }: { parent: { id: number; name: string; colour: Colour }; onDone: (id?: number) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('box');
  const [colour, setColour] = useState<Colour>(parent.colour);
  const create = useMutation({
    mutationFn: () => api.createPlace({ name: name.trim(), kind: 'box', parent_id: parent.id, icon, colour }),
    onSuccess: (b) => { qc.invalidateQueries(); onDone(b.id); },
  });
  const ok = !!name.trim() && !create.isPending;
  return (
    <>
      <Text style={s.h2}>{t('place.newBoxIn', { place: parent.name })}</Text>
      <Field value={name} onChange={setName} placeholder={t('place.boxPlaceholder')} autoFocus onSubmit={() => ok && create.mutate()} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {boxIcons.map((ic) => (
          <Pressable key={ic} onPress={() => setIcon(ic)} accessibilityRole="radio" accessibilityState={{ selected: ic === icon }} accessibilityLabel={ic}
            style={{ width: 44, height: 44, borderRadius: radii.button, borderWidth: 1.5, borderColor: ic === icon ? accents[colour] : dark.lineStrong, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={ic} color={ic === icon ? accents[colour] : dark.muted} />
          </Pressable>
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {colourNames.filter((c) => c !== 'grey' && c !== 'green').map((c) => (
          <Pressable key={c} onPress={() => setColour(c)} accessibilityRole="radio" accessibilityState={{ selected: c === colour }} accessibilityLabel={c}
            style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: accents[c], borderWidth: 3, borderColor: c === colour ? dark.text : 'transparent' }} />
        ))}
      </View>
      <Button label={t('place.createBox')} icon="plus" disabled={!ok} onPress={() => create.mutate()} />
    </>
  );
}

/** New place, or edit one: name, icon, colour, stock-check rhythm. */
function PlaceForm({ place, onDone }: { place?: { id: number; name: string; icon: string; colour: Colour; check_every_days: number | null; kind: string }; onDone: (id: number) => void }) {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const [name, setName] = useState(place?.name ?? '');
  const [icon, setIcon] = useState(place?.icon ?? 'jar');
  const [colour, setColour] = useState<Colour>(place?.colour ?? 'mint');
  const [every, setEvery] = useState<number | null>(place?.check_every_days ?? null);
  const save = useMutation({
    mutationFn: () => place
      ? api.updatePlace(place.id, { name: name.trim(), icon, colour, check_every_days: every })
      : api.createPlace({ name: name.trim(), icon, colour, check_every_days: every }),
    onSuccess: (p) => { qc.invalidateQueries(); onDone(p.id); },
  });
  const remove = useMutation({ mutationFn: () => api.deletePlace(place!.id), onSuccess: () => { qc.invalidateQueries(); nav.tab('home'); } });
  // A sheet, not Alert: Alert does nothing in browsers, so Delete did nothing on the web.
  const [asking, setAsking] = useState(false);
  return (
    <View style={s.screen}>
      <BackHeader title={place ? place.name : t('place.new')} />
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Field label={t('place.name')} value={name} onChange={setName} placeholder={t('place.namePlaceholder')} autoFocus={!place} />
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 12, color: dark.muted }}>{t('place.icon')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {placeIcons.map((ic) => (
              <Pressable key={ic} onPress={() => setIcon(ic)} accessibilityRole="radio" accessibilityState={{ selected: ic === icon }} accessibilityLabel={ic}
                style={{ width: 48, height: 48, borderRadius: radii.button, borderWidth: 1.5, borderColor: ic === icon ? accents[colour] : dark.lineStrong, backgroundColor: ic === icon ? dark.surface : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={ic} color={ic === icon ? accents[colour] : dark.muted} />
              </Pressable>
            ))}
          </View>
        </View>
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 12, color: dark.muted }}>{t('place.colour')}</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {colourNames.filter((c) => c !== 'grey' && c !== 'green').map((c) => (
              <Pressable key={c} onPress={() => setColour(c)} accessibilityRole="radio" accessibilityState={{ selected: c === colour }} accessibilityLabel={c}
                style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: accents[c], borderWidth: 3, borderColor: c === colour ? dark.text : 'transparent' }} />
            ))}
          </View>
        </View>
        <Choice label={t('place.checkEvery')} value={every} onChange={setEvery}
          options={[[null, t('place.never')], [7, t('place.weekly')], [14, t('place.twoWeeks')], [30, t('place.monthly')]]} />
        <Button label={place ? t('common.save') : t('place.create')} disabled={!name.trim() || save.isPending} onPress={() => save.mutate()} />
        {place && <Button kind="danger" label={t('place.delete')} onPress={() => setAsking(true)} />}
      </ScrollView>
      <Sheet open={asking} onClose={() => setAsking(false)}>
        <Text style={s.h2}>{t('place.deleteTitle', { name: place?.name ?? '' })}</Text>
        <Text style={s.muted}>{t('place.deleteHint')}</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button kind="quiet" label={t('common.cancel')} onPress={() => setAsking(false)} style={{ flex: 1 }} />
          <Button kind="danger" label={t('place.delete')} disabled={remove.isPending} onPress={() => remove.mutate()} style={{ flex: 1 }} />
        </View>
      </Sheet>
    </View>
  );
}

function ago(iso: string, t: TFunction): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days < 1) return t('time.today');
  if (days < 14) return t('time.daysAgo', { count: days });
  return t('time.weeksAgo', { count: Math.floor(days / 7) });
}

/** Stock check (mockup "Pantry check"): one item at a time, confirm, correct, or mark gone. */
export function CheckScreen({ placeId }: { placeId: number }) {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const place = useQuery({ queryKey: ['place', placeId], queryFn: () => api.place(placeId) });
  const [items, setItems] = useState<StockItem[] | null>(null);
  const [pos, setPos] = useState(0);
  const [count, setCount] = useState<number | null>(null);
  const [changes, setChanges] = useState({ corrected: 0, gone: 0 });
  const done = useMutation({ mutationFn: () => api.markChecked(placeId), onSuccess: () => qc.invalidateQueries() });

  // Fix the order once: soonest expiry first, then the rest.
  const list = items ?? (place.data ? [...place.data.stock].sort((a, b) => (a.days_left ?? 999) - (b.days_left ?? 999)) : null);
  if (list && !items) setItems(list);
  const cur = list?.[pos];
  const value = count ?? cur?.quantity ?? 0;

  const next = () => { setCount(null); setPos((n) => n + 1); };
  const apply = async (target: number) => {
    if (!cur) return;
    const diff = target - cur.quantity;
    if (diff < 0) await api.useStock(cur.id, -diff);
    if (diff > 0) await api.addStock({ product_id: cur.product_id, place_id: cur.place_id, quantity: diff, unit: cur.unit, expires_on: cur.expires_on });
    setChanges((c) => target === 0 ? { ...c, gone: c.gone + 1 } : diff ? { ...c, corrected: c.corrected + 1 } : c);
    next();
  };
  const finished = list && pos >= list.length;
  if (finished && !done.isSuccess && !done.isPending) done.mutate();

  return (
    <View style={s.screen}>
      <BackHeader title={t('check.title', { place: place.data?.name ?? '…' })} kicker={list ? `${Math.min(pos + 1, list.length)} / ${list.length}` : undefined}>
        {list && list.length > 0 && (
          <View style={{ height: 4, borderRadius: 2, backgroundColor: dark.surface }}>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: accents.mint, width: `${(Math.min(pos, list.length) / list.length) * 100}%` }} />
          </View>
        )}
      </BackHeader>
      <ScrollView contentContainerStyle={s.content}>
        {!finished && cur && (
          <>
            <Text style={{ color: dark.muted, fontSize: 13 }}>{t('check.hint')}</Text>
            <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 10 }}>
              <Icon name={cur.icon} size={44} color={accents[expiryColour(cur.days_left)]} />
              <Text style={{ fontSize: 22, fontWeight: '700', textAlign: 'center' }}>{cur.product_name}</Text>
              <Text style={s.muted}>{[cur.place_name, cur.days_left !== null ? t(expiryKey(cur.days_left)!.key, { count: expiryKey(cur.days_left)!.count }) : null].filter(Boolean).join(' · ')}</Text>
              <Text style={{ fontSize: 14 }}>{t('check.thinks')} <Text style={{ fontWeight: '700' }}>{cur.quantity}{cur.unit !== 'pcs' ? ` ${cur.unit}` : ''}</Text></Text>
              <Stepper big value={value} onMinus={() => setCount(Math.max(0, value - 1))} onPlus={() => setCount(value + 1)} />
            </Card>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button kind="quiet" label={t('check.gone')} style={{ flex: 1 }} onPress={() => apply(0)} />
              <Button kind="quiet" label={t('check.skip')} style={{ flex: 1 }} onPress={next} />
              <Button kind="light" label={count !== null && count !== cur.quantity ? t('check.fix') : t('check.correct')} style={{ flex: 1 }} onPress={() => apply(value)} />
            </View>
          </>
        )}
        {finished && (
          <View style={{ alignItems: 'center', gap: 12, paddingTop: 40 }}>
            <View style={{ width: 72, height: 72, borderRadius: radii.hero, backgroundColor: '#17381F', alignItems: 'center', justifyContent: 'center' }}>
              <Glyph name="check" size={34} color={accents.mint} stroke={2.5} />
            </View>
            <Text style={{ fontSize: 22, fontWeight: '700' }}>{t('check.doneTitle', { place: place.data?.name })}</Text>
            <Text style={[s.muted, { fontSize: 14, textAlign: 'center' }]}>{t('check.summary', { corrected: changes.corrected, gone: changes.gone })}</Text>
            <Button label={t('common.done')} style={{ alignSelf: 'stretch', marginTop: 12 }} onPress={nav.back} />
          </View>
        )}
        {list && list.length === 0 && <Empty>{t('place.empty')}</Empty>}
      </ScrollView>
    </View>
  );
}
