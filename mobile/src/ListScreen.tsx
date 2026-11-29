import { accents, brand, categoryColour, dark, nearbyStores, radii, suggestIcon, type ListEntry, type Store } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { api } from './api';
import { useNav } from './nav';
import { Button, Choice, Empty, Field, Glyph, Header, Icon, s, Segmented, Sheet, Text } from './ui';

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
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ListEntry | null>(null);
  const [picking, setPicking] = useState(false);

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
  const hasDone = l?.groups.some((g) => g.entries.some((e) => e.done));
  const byLocation = !storeId && !!l?.store && nearHere[0]?.id === l.store.id;

  return (
    <View style={s.screen}>
      <Header>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View>
            <Text style={s.title}>{t('list.title')}</Text>
            {l && <Text style={s.muted}>{t('list.left', { count: l.open_count })}</Text>}
          </View>
          <Button small label={`+ ${t('list.add')}`} onPress={() => setAdding(true)} />
        </View>
        {!!lists.data?.length && (
          <Segmented value={listId} onChange={(id) => { setPicked(id); setStoreId(undefined); }}
            options={lists.data.map((li) => [li.id, li.name, li.open_count])} />
        )}
      </Header>
      <ScrollView contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} tintColor={accents.mint} />}>
        {l && (
          <Pressable onPress={() => setPicking(true)} accessibilityRole="button"
            style={{ backgroundColor: l.store ? brand.green : dark.surface, borderRadius: radii.card, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 36, height: 36, borderRadius: radii.button, backgroundColor: l.store ? accents.mint : dark.ground, alignItems: 'center', justifyContent: 'center' }}>
              <Glyph name="pin" size={18} color={l.store ? brand.greenDeep : dark.muted} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '700' }}>{l.store?.label ?? t('list.noStoreTitle')}</Text>
              <Text style={{ fontSize: 12, color: l.store ? brand.greenLight : dark.muted }}>
                {!l.store ? t('list.noStore') : byLocation ? t('list.byLocation') : t('list.sortedFor')}
              </Text>
            </View>
            {l.store && (
              <Pressable onPress={() => nav.go({ name: 'store', id: l.store!.id })} hitSlop={10}>
                <Text style={{ color: accents.mint, fontWeight: '700', fontSize: 13 }}>{t('list.order')}</Text>
              </Pressable>
            )}
          </Pressable>
        )}

        {l?.groups.map((g) => {
          const c = g.only_at ? dark.muted : accents[categoryColour(g.entries[0]?.category ?? g.title)];
          const title = g.only_at ? t('list.onlyAt', { chain: g.only_at }) : g.title;
          return (
            <View key={`${g.only_at ? 'only' : g.aisle_id ?? 'cat'}-${g.title}`} style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: c }} />
                <Text style={{ color: dark.muted, fontSize: 12, fontWeight: '700', letterSpacing: 1 }}>{title.toUpperCase()}</Text>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {[...g.entries].sort((a, b) => Number(a.done) - Number(b.done)).map((e) => (
                  <Pressable key={e.id} onPress={() => toggle.mutate(e)} onLongPress={() => setEditing(e)} delayLongPress={350}
                    accessibilityRole="checkbox" accessibilityState={{ checked: e.done }} accessibilityHint={t('list.longPress')}
                    style={({ pressed }) => ({ width: '31.6%', minHeight: 96, borderRadius: radii.card, borderWidth: e.done ? 1 : 1.5, borderStyle: e.done ? 'dashed' : 'solid',
                      borderColor: e.done ? dark.lineStrong : c, backgroundColor: e.done ? 'transparent' : dark.surface, alignItems: 'center', justifyContent: 'center', gap: 4, padding: 6, opacity: pressed ? 0.7 : 1 })}>
                    {e.reason !== 'manual' && !e.done && (
                      <View style={{ position: 'absolute', top: 5, right: 5, backgroundColor: accents.butter, borderRadius: 4, paddingHorizontal: 4 }}>
                        <Text style={{ color: dark.ink, fontSize: 10, fontWeight: '700' }}>{e.reason === 'used_up' ? '0' : 'min'}</Text>
                      </View>
                    )}
                    <Icon name={suggestIcon(e.name)} size={26} color={e.done ? dark.faint : c} />
                    <Text numberOfLines={1} style={{ color: e.done ? dark.faint : dark.text, fontWeight: '600', fontSize: 13, textDecorationLine: e.done ? 'line-through' : 'none' }}>{e.name}</Text>
                    {!!e.note && <Text numberOfLines={1} style={{ color: e.done ? dark.faint : dark.muted, fontSize: 11 }}>{e.note}</Text>}
                  </Pressable>
                ))}
              </View>
            </View>
          );
        })}
        {l && l.groups.length === 0 && <Empty>{t('list.empty')}</Empty>}
        {hasDone && <Button kind="quiet" label={t('list.clearDone')} onPress={() => clear.mutate()} />}
        {l && <Text style={[s.muted, { textAlign: 'center' }]}>{t('list.tapHint')}</Text>}
      </ScrollView>

      {listId && <AddSheet open={adding} listId={listId} onClose={() => setAdding(false)} />}
      <NoteSheet key={editing?.id ?? 0} entry={editing} onClose={() => setEditing(null)} />
      {l && (
        <Sheet open={picking} onClose={() => setPicking(false)}>
          <Text style={s.h2}>{t('list.pickStore')}</Text>
          <Choice value={l.store?.id ?? null} onChange={(id) => { setStoreId(id ?? undefined); setPicking(false); }}
            options={l.stores.map((st) => [st.id, st.label] as [number, string])} />
          {nearHere.length > 0 && <Text style={s.muted}>{t('list.alsoNear')}: {nearHere.map((x) => x.label).join(', ')}</Text>}
          {current && l.stores.some((st) => st.latitude != null) && (
            <Pressable onPress={() => api.updateList(current.id, { auto_store: !current.auto_store }).then(refresh)} style={[s.row, { minHeight: 44 }]}>
              <Text style={{ flex: 1 }}>{t('list.autoStore')}</Text>
              <Text style={{ color: current.auto_store ? accents.mint : dark.muted, fontWeight: '700' }}>{current.auto_store ? t('common.on') : t('common.off')}</Text>
            </Pressable>
          )}
          <Button kind="outline" icon="store" label={t('list.manageStores')} onPress={() => { setPicking(false); nav.go({ name: 'stores' }); }} />
        </Sheet>
      )}
    </View>
  );
}

function AddSheet({ open, listId, onClose }: { open: boolean; listId: number; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [onlyAt, setOnlyAt] = useState<number | null>(null);
  const add = useMutation({
    mutationFn: () => api.addEntry(listId, { name: name.trim(), note: note.trim(), chain_id: onlyAt }),
    onSuccess: () => { setName(''); setNote(''); setOnlyAt(null); qc.invalidateQueries(); },
  });
  return (
    <Sheet open={open} onClose={onClose}>
      <View style={[s.row]}>
        <View style={{ width: 48, height: 48, borderRadius: radii.button, backgroundColor: brand.green, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={name ? suggestIcon(name) : 'basket'} color={accents.mint} />
        </View>
        <Text style={[s.h2, { flex: 1 }]}>{t('list.addTitle')}</Text>
      </View>
      <Field value={name} onChange={setName} placeholder={t('list.addPlaceholder')} autoFocus onSubmit={() => name.trim() && add.mutate()} />
      <Field value={note} onChange={setNote} placeholder={t('list.notePlaceholder')} />
      {!!chains.data?.chains.length && (
        <Choice label={t('list.onlyAtLabel')} value={onlyAt} onChange={setOnlyAt}
          options={[[null, t('list.anyChain')], ...chains.data.chains.map((c) => [c.id, c.name] as [number, string])]} />
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button kind="quiet" label={t('common.done')} style={{ flex: 1 }} onPress={onClose} />
        <Button label={t('list.add')} style={{ flex: 1 }} disabled={!name.trim() || add.isPending} onPress={() => add.mutate()} />
      </View>
      <Text style={s.muted}>{t('list.addHint')}</Text>
    </Sheet>
  );
}

/** Long-press a tile (mockup "Note"): note, category, only at one chain, delete. */
function NoteSheet({ entry, onClose }: { entry: ListEntry | null; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  // Keyed by entry, so the form starts from the tapped entry each time.
  const [note, setNote] = useState(entry?.note ?? '');
  const [category, setCategory] = useState(entry?.category ?? 'Other');
  const [onlyAt, setOnlyAt] = useState<number | null>(entry?.chain_id ?? null);
  const save = useMutation({
    mutationFn: () => api.updateEntry(entry!.id, { note: note.trim(), category, chain_id: onlyAt }),
    onSuccess: () => { qc.invalidateQueries(); onClose(); },
  });
  const remove = useMutation({ mutationFn: () => api.deleteEntry(entry!.id), onSuccess: () => { qc.invalidateQueries(); onClose(); } });
  if (!entry) return null;
  const c = accents[categoryColour(category)];
  return (
    <Sheet open={!!entry} onClose={onClose}>
      <View style={s.row}>
        <View style={{ width: 48, height: 48, borderRadius: radii.button, backgroundColor: brand.green, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={suggestIcon(entry.name)} color={accents.mint} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.h2}>{entry.name}</Text>
          <Text style={[s.muted, { color: c }]}>{category}{entry.reason !== 'manual' ? ` · ${t(`list.reason.${entry.reason}`)}` : ''}</Text>
        </View>
      </View>
      <Field label={t('list.noteLabel')} value={note} onChange={setNote} placeholder={t('list.notePlaceholder')} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Choice label={t('list.category')} value={category} onChange={setCategory} options={(cats.data ?? [entry.category]).map((x) => [x, x] as [string, string])} />
      </ScrollView>
      {!!chains.data?.chains.length && (
        <Choice label={t('list.onlyAtLabel')} value={onlyAt} onChange={setOnlyAt}
          options={[[null, t('list.anyChain')], ...chains.data.chains.map((ch) => [ch.id, ch.name] as [number, string])]} />
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button kind="danger" icon="trash" label={t('common.delete')} style={{ flex: 1 }} onPress={() => remove.mutate()} />
        <Button label={t('list.saveNote')} style={{ flex: 1.4 }} disabled={save.isPending} onPress={() => save.mutate()} />
      </View>
      <Text style={s.muted}>{t('list.noteHint')}</Text>
    </Sheet>
  );
}
