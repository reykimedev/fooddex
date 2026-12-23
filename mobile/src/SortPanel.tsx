import {
  accents, ApiError, brand, categoryColour, dark, entryNames, itemIcon, orderAfterMove, radii, type Aisle, type ListDetail, type ListEntry, type Store,
} from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { api } from './api';
import { useCategories } from './Categories';
import { moveTo } from './dragOrder';
import { DragHandle, useRowDrag } from './dragRows';
import { Button, Glyph, Icon, s, Text } from './ui';

/** Where changes to the order go: the chain's aisles (all branches that follow it) or this branch's own. */
export function useStoreOrder(store: Store) {
  const detail = useQuery({ queryKey: ['store', store.id], queryFn: () => api.store(store.id) });
  const forChain = detail.data?.aisles_from === 'chain' && store.chain_id != null;
  const owner = forChain ? { chain_id: store.chain_id! } : { store_id: store.id };
  return { detail, forChain, owner };
}

const label = { color: dark.muted, fontSize: 12, fontWeight: '700' as const, letterSpacing: 1 };

type Group = ListDetail['groups'][number];
type Row = { kind: 'section'; key: string; group: Group } | { kind: 'item'; key: string; entry: ListEntry };

/** The section a row stands in: the last heading above it. */
const sectionOf = (rows: readonly Row[], at: number): Group | null => {
  for (let i = at; i >= 0; i--) { const r = rows[i]; if (r.kind === 'section') return r.group; }
  return null;
};

/**
 * Sort mode, for arranging the list (not for buying): drag an item by its handle to its place on the walk, in
 * its section or into another one; arrows move whole sections; a tap on an item picks its section from all of
 * them. Saved for the chain, or for this branch alone.
 */
export function SortPanel({ list, store, onMove, onEditAisle, onDone }: {
  list: ListDetail; store: Store; onMove: (e: ListEntry) => void; onEditAisle: (a: Aisle | 'new') => void; onDone: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const cats = useCategories();
  const { detail, forChain, owner } = useStoreOrder(store);
  const types = useQuery({ queryKey: ['types', ''], queryFn: () => api.types('') });
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false); // the page holds still while an item is dragged
  const [leaving, setLeaving] = useState(false); // back to the chain's order loses the branch's own: ask first
  // The new place shows at once, until the list comes again.
  const [moved, setMoved] = useState<{ for: ListDetail; rows: Row[] } | null>(null);
  const aisles = detail.data?.aisles ?? [];
  const groups = list.groups.filter((g) => !g.only_at && !g.away && g.entries.some((e) => !e.done));
  const shown = groups.filter((g) => g.aisle_id != null).map((g) => g.aisle_id!);
  const rows: Row[] = moved?.for === list ? moved.rows : groups.flatMap((g): Row[] => [
    { kind: 'section', key: `s${g.aisle_id ?? g.title}`, group: g },
    ...g.entries.filter((e) => !e.done).map((e): Row => ({ kind: 'item', key: `e${e.id}`, entry: e })),
  ]);
  const fail = (e: unknown) => { setMoved(null); setError(e instanceof ApiError ? e.message : t('list.sortOffline')); };
  const settled = { onSuccess: () => { setError(null); return qc.invalidateQueries(); }, onError: fail };
  const order = useMutation({ mutationFn: (ids: number[]) => api.orderAisles(ids), ...settled });
  // Up: in front of the aisle above it on this list (aisles with nothing on the list keep their place).
  const move = (id: number, dir: -1 | 1) => {
    const other = shown[shown.indexOf(id) + dir];
    if (other == null) return;
    const ids = aisles.map((a) => a.id).filter((x) => x !== id);
    const at = ids.indexOf(other);
    ids.splice(dir < 0 ? at : at + 1, 0, id);
    order.mutate(ids);
  };
  const names = (e: ListEntry) => entryNames(e, types.data?.find((x) => x.id === e.type_id));
  const arrange = useMutation({
    mutationFn: async ({ entry, to, from, items }: { entry: ListEntry; to: Aisle; from: number | null; items: ListEntry[] }) => {
      if (from !== to.id) await api.placeItem({ ...owner, item: entry.name, aisle_name: to.name });
      await api.updateAisle(to.id, { item_order: orderAfterMove(to.item_order, items.map(names), items.indexOf(entry)) });
    },
    ...settled,
  });
  const drop = (from: number, to: number) => {
    const row = rows[from];
    if (row?.kind !== 'item' || arrange.isPending) return;
    // Above the first heading is the top of the first section.
    const next = moveTo(rows, from, Math.max(to, 1));
    const at = next.indexOf(row);
    const section = sectionOf(next, at);
    const aisle = aisles.find((a) => a.id === section?.aisle_id);
    if (!section || !aisle) return; // things without a section have no order to keep
    const start = next.findIndex((r) => r.kind === 'section' && r.group === section) + 1;
    const end = next.findIndex((r, i) => i >= start && r.kind === 'section');
    const items = next.slice(start, end < 0 ? undefined : end).flatMap((r) => (r.kind === 'item' ? [r.entry] : []));
    setMoved({ for: list, rows: next });
    arrange.mutate({ entry: row.entry, to: aisle, from: sectionOf(rows, from)?.aisle_id ?? null, items });
  };
  // Dragging near an edge scrolls the page along.
  const page = useRef<ComponentRef<typeof ScrollView>>(null);
  const at = useRef({ y: 0, height: 0, content: 0 });
  const scrollBy = (px: number) => {
    const { y, height, content } = at.current;
    const to = Math.max(0, Math.min(content - height, y + px));
    page.current?.scrollTo({ y: to, animated: false });
    at.current.y = to;
    return to - y;
  };
  const drag = useRowDrag(rows.length, drop, setDragging, scrollBy);
  const scope = useMutation({
    mutationFn: (branch: boolean) => (branch ? api.customiseStore(store.id) : api.inheritStore(store.id)),
    onSuccess: () => { setLeaving(false); return settled.onSuccess(); },
    onError: fail,
  });
  // Categories no aisle covers yet become aisles, in the order they show now.
  const makeAisles = useMutation({
    mutationFn: async (keys: string[]) => {
      for (const key of keys) await api.createAisle({ ...owner, name: cats.name(key), categories: [key] });
    },
    ...settled,
  });
  const loose = groups.filter((g) => g.aisle_id == null).map((g) => g.title);
  const colourOf = (g: Group | null) => accents[categoryColour(g?.entries[0]?.category ?? g?.title ?? 'Other')];

  const item = (e: ListEntry, colour: string, i: number, lifted = false) => (
    <View style={[s.row, { gap: 10, minHeight: 48, paddingLeft: 12, borderRadius: radii.button, backgroundColor: dark.surface, borderWidth: 1.5, borderColor: lifted ? accents.mint : dark.surface }]}>
      <Icon name={itemIcon(types.data?.find((x) => x.id === e.type_id)?.icon, e.name, e.category)} size={20} color={colour} />
      <Pressable onPress={() => onMove(e)} onLongPress={() => drag.hold(i)} delayLongPress={350} accessibilityRole="button" accessibilityHint={t('list.moveHint')} style={{ flex: 1, minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ fontWeight: '600' }} numberOfLines={1}>{e.name}</Text>
      </Pressable>
      <DragHandle label={t('stores.dragHandle', { name: e.name })} lifted={lifted} grip={drag.grip(i)} onUp={() => i > 1 && drop(i, i - 1)} onDown={() => i < rows.length - 1 && drop(i, i + 1)} />
    </View>
  );
  const heading = (g: Group) => {
    const k = g.aisle_id != null ? shown.indexOf(g.aisle_id) : -1;
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 12, paddingBottom: 2 }}>
        <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: colourOf(g) }} />
        {g.aisle_id != null ? (
          <Pressable style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }} accessibilityRole="button" accessibilityHint={t('list.editAisle')}
            onPress={() => { const a = aisles.find((x) => x.id === g.aisle_id); if (a) onEditAisle(a); }}>
            <Text style={[label, { flexShrink: 1 }]}>{g.title.toUpperCase()}</Text>
            <Glyph name="edit" size={14} color={dark.muted} />
          </Pressable>
        ) : (
          <Text style={[label, { flex: 1 }]}>{t('list.noAisle', { category: cats.name(g.title) }).toUpperCase()}</Text>
        )}
        {g.aisle_id != null && (
          <>
            <SortButton glyph="up" label={t('list.aisleUp')} disabled={k <= 0 || order.isPending} onPress={() => move(g.aisle_id!, -1)} />
            <SortButton glyph="down" label={t('list.aisleDown')} disabled={k >= shown.length - 1 || order.isPending} onPress={() => move(g.aisle_id!, 1)} />
          </>
        )}
      </View>
    );
  };

  const held = drag.drag;
  const box = held ? drag.box(held.from) : undefined;
  const to = held ? drag.target(held.dy) : null;
  const line = held && to !== null && to !== held.from ? drag.box(to) : undefined;
  const heldRow = held ? rows[held.from] : undefined;
  return (
    <ScrollView contentContainerStyle={[s.content, { paddingBottom: 24 }]} scrollEnabled={!dragging}
      ref={page} scrollEventThrottle={16} onScroll={(e) => { at.current.y = e.nativeEvent.contentOffset.y; }}
      onLayout={(e) => { at.current.height = e.nativeEvent.layout.height; }} onContentSizeChange={(_w, h) => { at.current.content = h; }}>
      <View style={{ gap: 10, padding: 12, borderRadius: radii.card, backgroundColor: brand.green }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Glyph name="sort" size={20} color={accents.mint} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700' }}>{t('list.sortingFor', { store: store.label })}</Text>
            <Text style={{ fontSize: 12, color: brand.greenLight }}>
              {forChain ? t('list.savedForChain', { chain: store.chain_name ?? '' }) : t('list.savedForBranch')}
            </Text>
          </View>
          <Button small kind="light" label={t('common.done')} onPress={onDone} />
        </View>
        {store.chain_id != null && !!detail.data && (
          <Pressable onPress={() => (forChain ? scope.mutate(true) : setLeaving(true))} disabled={scope.isPending} accessibilityRole="switch"
            accessibilityState={{ checked: !forChain }} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40 }}>
            <Text style={{ flex: 1, fontWeight: '600' }}>{t('list.onlyBranch', { store: store.name })}</Text>
            <View style={{ width: 44, height: 26, borderRadius: 13, padding: 3, backgroundColor: forChain ? dark.ground : accents.mint, alignItems: forChain ? 'flex-start' : 'flex-end' }}>
              <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: forChain ? dark.muted : dark.ink }} />
            </View>
          </Pressable>
        )}
        {leaving && !forChain && (
          <View style={{ gap: 8 }}>
            <Text style={{ fontSize: 13 }}>{t('list.leaveBranch', { chain: store.chain_name ?? '' })}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button small kind="light" label={t('list.leaveBranchYes')} disabled={scope.isPending} onPress={() => scope.mutate(false)} />
              <Button small kind="quiet" label={t('common.cancel')} onPress={() => setLeaving(false)} />
            </View>
          </View>
        )}
      </View>
      <Text style={s.muted}>{t('list.sortHint')}</Text>
      {!!error && <Text style={{ color: accents.rose }}>{error}</Text>}
      <View {...drag.card} style={{ zIndex: held ? 1 : 0 }}>
        {rows.map((r, i) => (
          <View key={r.key} onLayout={drag.measure(i)} style={{ paddingVertical: 3, opacity: held?.from === i ? 0.3 : 1 }}>
            {r.kind === 'section' ? heading(r.group) : item(r.entry, colourOf(sectionOf(rows, i)), i)}
          </View>
        ))}
        {line && (
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, height: 3, borderRadius: 2, backgroundColor: accents.mint,
            top: (to! < held!.from ? line.y : line.y + line.height) - 1 }} />
        )}
        {held && box && heldRow?.kind === 'item' && (
          <View pointerEvents="none" style={{ position: 'absolute', left: -4, right: -4, top: box.y + held.dy, elevation: 6 }}>
            {item(heldRow.entry, colourOf(sectionOf(rows, held.from)), held.from, true)}
          </View>
        )}
      </View>
      {loose.length > 0 && (
        <Button kind="outline" label={t('list.makeAisles', { count: loose.length })} disabled={makeAisles.isPending} onPress={() => makeAisles.mutate(loose)} />
      )}
      <Button kind="outline" icon="plus" label={t('list.addAisle')} onPress={() => onEditAisle('new')} />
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
