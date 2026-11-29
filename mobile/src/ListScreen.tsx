import { accents, categoryColour, dark, nearbyStores, radii, suggestIcon, type Store } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { api } from './api';
import { Header, Icon, s, Title } from './ui';

export function ListScreen() {
  const { t } = useTranslation();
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
  const toggle = useMutation({ mutationFn: (e: { id: number; done: boolean }) => api.updateEntry(e.id, { done: !e.done }), onSuccess: refresh });
  const [name, setName] = useState('');
  const add = useMutation({ mutationFn: () => api.addEntry(listId!, { name: name.trim() }), onSuccess: () => { setName(''); refresh(); } });

  return (
    <View style={s.screen}>
      <Header>
        <Title>{t('list.title')}</Title>
        <View style={{ flexDirection: 'row', gap: 4, padding: 4, borderRadius: radii.button, backgroundColor: dark.ground }}>
          {lists.data?.map((l) => {
            const on = l.id === listId;
            return (
              <Pressable key={l.id} onPress={() => { setPicked(l.id); setStoreId(undefined); }} style={{ flex: 1, height: 36, borderRadius: radii.chip, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? dark.text : 'transparent' }}>
                <Text style={{ color: on ? dark.ink : dark.text, fontWeight: '700', fontSize: 13 }}>{l.name} {l.open_count}</Text>
              </Pressable>
            );
          })}
        </View>
      </Header>
      <ScrollView contentContainerStyle={s.content}>
        {!!list.data?.stores.length && (
          <View style={{ gap: 6 }}>
            <Text style={{ color: dark.muted, fontSize: 12 }}>
              {!storeId && nearHere[0]?.id === list.data.store?.id ? t('list.nearby') : t('list.sortedFor')}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {list.data.stores.map((st) => {
                const on = st.id === list.data?.store?.id;
                return (
                  <Pressable key={st.id} onPress={() => setStoreId(st.id)} style={{ height: 32, paddingHorizontal: 10, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: on ? accents.mint : dark.surface }}>
                    <Text style={{ color: on ? dark.ink : dark.text, fontWeight: '600', fontSize: 13 }}>{st.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput value={name} onChangeText={setName} placeholder={t('list.addPlaceholder')} placeholderTextColor={dark.faint}
            onSubmitEditing={() => name.trim() && add.mutate()}
            style={{ flex: 1, height: 44, borderRadius: radii.button, borderWidth: 1, borderColor: dark.lineStrong, color: dark.text, paddingHorizontal: 12 }} />
          <Pressable onPress={() => name.trim() && add.mutate()} style={{ height: 44, paddingHorizontal: 16, borderRadius: radii.button, backgroundColor: accents.mint, justifyContent: 'center' }}>
            <Text style={{ fontWeight: '700' }}>{t('list.add')}</Text>
          </Pressable>
        </View>
        {list.data?.groups.length === 0 && <Text style={s.empty}>{t('list.empty')}</Text>}
        {list.data?.groups.map((g) => {
          const c = g.only_at ? dark.muted : accents[categoryColour(g.entries[0]?.category ?? g.title)];
          const title = g.only_at ? t('list.onlyAt', { chain: g.only_at }) : g.title;
          return (
            <View key={`${g.only_at ? 'only' : g.aisle_id ?? 'cat'}-${g.title}`} style={{ gap: 8 }}>
              <Text style={{ color: dark.muted, fontSize: 12, fontWeight: '700', letterSpacing: 1 }}>{title.toUpperCase()}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {g.entries.map((e) => (
                  <Pressable key={e.id} onPress={() => toggle.mutate(e)} style={{ width: '31.5%', minHeight: 92, borderRadius: radii.card, borderWidth: e.done ? 1 : 1.5, borderStyle: e.done ? 'dashed' : 'solid', borderColor: e.done ? dark.lineStrong : c, backgroundColor: dark.surface, alignItems: 'center', justifyContent: 'center', gap: 4, padding: 6 }}>
                    <Icon name={suggestIcon(e.name)} size={26} color={e.done ? dark.faint : c} />
                    <Text style={{ color: e.done ? dark.faint : dark.text, fontWeight: '600', fontSize: 13, textDecorationLine: e.done ? 'line-through' : 'none' }}>{e.name}</Text>
                    {!!e.note && <Text style={{ color: dark.muted, fontSize: 11, textAlign: 'center' }}>{e.note}</Text>}
                  </Pressable>
                ))}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}
