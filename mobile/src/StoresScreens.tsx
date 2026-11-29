import { accents, dark, radii, type Aisle, type Chain, type ChainKind, type Placement } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { api } from './api';
import { useNav } from './nav';
import { BackHeader, Button, Card, Check, Choice, Empty, Field, Glyph, IconButton, Note, s, SectionTitle, Sheet, Text } from './ui';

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
  const [chainName, setChainName] = useState('');

  return (
    <View style={s.screen}>
      <BackHeader title={t('stores.title')} kicker={t('stores.kicker')} />
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Text style={s.muted}>{t('stores.hint')}</Text>
        {data.data?.chains.some((c) => c.builtin_key) && <Text style={s.muted}>{t('stores.builtinHint')}</Text>}
        {byKind(data.data?.chains ?? []).map(([kind, chains]) => [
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
        {!!data.data?.stores.length && (
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            {data.data.stores.map((st, n) => (
              <Row key={st.id} first={n === 0} title={st.name} sub={t('stores.ownAisles')} pin={st.latitude != null} onPress={() => nav.go({ name: 'store', id: st.id })} />
            ))}
          </Card>
        )}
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

/** A chain's aisles, which every branch follows unless it has its own. */
export function ChainScreen({ id }: { id: number }) {
  const { t } = useTranslation();
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const aisles = useQuery({ queryKey: ['chain-aisles', id], queryFn: () => api.chainAisles(id) });
  const chain = chains.data?.chains.find((c) => c.id === id);
  return (
    <View style={s.screen}>
      <BackHeader title={chain?.name ?? '…'} kicker={t('stores.chainKicker')} />
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Text style={s.muted}>{t('stores.chainHint')}</Text>
        {aisles.data && <AislesEditor owner={{ chain_id: id }} aisles={aisles.data.aisles} />}
        {aisles.data && <Placements owner={{ chain_id: id }} aisles={aisles.data.aisles} placements={aisles.data.placements} inherited={[]} />}
      </ScrollView>
    </View>
  );
}

/** One branch (mockup "Sort"): its walking order, location, and items in other aisles. */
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

  return (
    <View style={s.screen}>
      <BackHeader title={st?.label ?? '…'} kicker={st ? (own ? t('stores.ownAisles') : t('stores.followsChain', { chain: st.chain_name })) : undefined} />
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        {st && (
          <>
            <Text style={s.muted}>{t('stores.orderIntro')}</Text>
            {own ? <AislesEditor owner={{ store_id: id }} aisles={st.aisles} /> : (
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
            <Card style={{ gap: 0, paddingVertical: 4 }}>
              <Check label={t('stores.pickHere')} value={st.latitude != null}
                sub={locating === 'failed' ? t('stores.locationFailed') : st.latitude != null ? t('stores.locationSet') : t('stores.noLocation')}
                onChange={(v) => (v ? locate() : clearLocation.mutate())} />
              {st.chain_id && (
                <>
                  <View style={s.divider} />
                  <Pressable onPress={() => (own ? inherit.mutate() : customise.mutate())} style={[s.row, { minHeight: 52, justifyContent: 'space-between' }]}>
                    <Text style={{ fontSize: 15, fontWeight: '500' }}>{own ? t('stores.inherit') : t('stores.customise')}</Text>
                    <Text style={{ color: dark.muted }}>{st.chain_name}</Text>
                  </Pressable>
                </>
              )}
            </Card>
            {locating === 'busy' && <Note>{t('stores.locating')}</Note>}
            <Placements owner={{ store_id: id }} aisles={st.aisles} placements={st.placements} inherited={st.chain_placements} chainName={st.chain_name} />
            <Button kind="danger" icon="trash" label={t('stores.delete')} onPress={() => remove.mutate()} />
          </>
        )}
      </ScrollView>
    </View>
  );
}

type Owner = { chain_id: number } | { store_id: number };

function AislesEditor({ owner, aisles }: { owner: Owner; aisles: Aisle[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries();
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const [open, setOpen] = useState<Aisle | null>(null);
  const [name, setName] = useState('');
  const order = useMutation({ mutationFn: (ids: number[]) => api.orderAisles(ids), onSuccess: refresh });
  const create = useMutation({ mutationFn: () => api.createAisle({ ...owner, name: name.trim() }), onSuccess: () => { setName(''); refresh(); } });
  const update = useMutation({ mutationFn: (a: { id: number; categories: string[] }) => api.updateAisle(a.id, { categories: a.categories }), onSuccess: (a) => { setOpen(a); refresh(); } });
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
        {aisles.map((a, i) => (
          <View key={a.id} style={[s.row, { minHeight: 56, borderTopWidth: i ? 1 : 0, borderColor: dark.line }]}>
            <Text style={{ color: dark.faint, width: 22 }}>{i + 1}</Text>
            <Pressable onPress={() => setOpen(a)} style={{ flex: 1 }} accessibilityRole="button">
              <Text style={s.text}>{a.name}</Text>
              <Text style={s.muted} numberOfLines={1}>{a.categories.length ? a.categories.join(', ') : t('stores.tapToAdd')}</Text>
            </Pressable>
            <IconButton glyph="up" label={t('stores.up')} size={36} onPress={() => move(i, -1)} />
            <IconButton glyph="down" label={t('stores.down')} size={36} onPress={() => move(i, 1)} />
          </View>
        ))}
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
  const [item, setItem] = useState('');
  const [aisle, setAisle] = useState<string | null>(null);
  const place = useMutation({ mutationFn: () => api.placeItem({ ...owner, item: item.trim(), aisle_name: aisle! }), onSuccess: () => { setItem(''); qc.invalidateQueries(); } });
  const unplace = useMutation({ mutationFn: (pid: number) => api.unplaceItem(pid), onSuccess: () => qc.invalidateQueries() });
  const own = new Set(placements.map((p) => p.item));
  return (
    <>
      <SectionTitle>{t('stores.placed')}</SectionTitle>
      <Text style={s.muted}>{t('stores.placedHint')}</Text>
      {(placements.length > 0 || inherited.length > 0) && (
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          {placements.map((p, n) => (
            <View key={p.id} style={[s.row, { minHeight: 48, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
              <Text style={[s.text, { flex: 1 }]}>{p.item}</Text>
              <Text style={{ color: dark.muted }}>{p.aisle_name}</Text>
              <IconButton glyph="close" label={t('common.delete')} size={32} onPress={() => unplace.mutate(p.id)} />
            </View>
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
          <Field value={item} onChange={setItem} placeholder={t('stores.item')} />
          <Choice value={aisle} onChange={setAisle} options={aisles.map((a) => [a.name, a.name] as [string, string])} />
          <Button label={t('stores.place')} disabled={!item.trim() || !aisle} onPress={() => place.mutate()} />
        </Card>
      ) : <Empty>{t('stores.noAisles')}</Empty>}
    </>
  );
}
