import { accents, categoryColour, dark, radii, suggestIcon } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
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
  const list = useQuery({ queryKey: ['list', listId], queryFn: () => api.list(listId!), enabled: !!listId });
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
              <Pressable key={l.id} onPress={() => setPicked(l.id)} style={{ flex: 1, height: 36, borderRadius: radii.chip, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? dark.text : 'transparent' }}>
                <Text style={{ color: on ? dark.ink : dark.text, fontWeight: '700', fontSize: 13 }}>{l.name} {l.open_count}</Text>
              </Pressable>
            );
          })}
        </View>
      </Header>
      <ScrollView contentContainerStyle={s.content}>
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
          const c = accents[categoryColour(g.category)];
          return (
            <View key={g.category} style={{ gap: 8 }}>
              <Text style={{ color: dark.muted, fontSize: 12, fontWeight: '700', letterSpacing: 1 }}>{g.category.toUpperCase()}</Text>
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
