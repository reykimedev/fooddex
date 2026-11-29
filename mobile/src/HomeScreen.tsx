import { accents, brand, dark, expiryColour, expiryKey, radii } from '@fooddex/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';
import { api } from './api';
import { Header, Icon, s, Title } from './ui';

export function HomeScreen() {
  const { t } = useTranslation();
  const overview = useQuery({ queryKey: ['overview'], queryFn: api.overview });
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const o = overview.data;
  return (
    <View style={s.screen}>
      <Header><Title>fooddex<Text style={{ color: accents.mint }}>.</Text></Title></Header>
      <ScrollView contentContainerStyle={s.content}>
        {overview.isLoading && <Text style={s.empty}>{t('common.loading')}</Text>}
        {overview.isError && <Text style={s.empty}>{t('common.error')}</Text>}
        {o && (
          <>
            <View style={{ backgroundColor: brand.green, borderRadius: radii.hero, padding: 16, gap: 4 }}>
              <Text style={{ color: accents.mint, fontWeight: '600', fontSize: 13 }}>{t('home.thisWeek')}</Text>
              <Text style={{ color: dark.text, fontSize: 48, fontWeight: '700' }}>
                {o.use_soon.length} <Text style={{ fontSize: 20 }}>{t('home.toUseUp')}</Text>
              </Text>
              <Text style={{ color: brand.greenLight, fontSize: 13 }}>{t('home.summary', { low: o.low_stock.length, list: o.open_list_entries })}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {[[o.item_count, t('home.items'), accents.lilac], [o.open_list_entries, t('home.onList'), accents.butter],
                [places.data?.length ?? 0, t('home.places'), accents.aqua]].map(([n, label, bg]) => (
                <View key={String(label)} style={{ flex: 1, backgroundColor: String(bg), borderRadius: radii.card, padding: 12 }}>
                  <Text style={{ color: dark.ink, fontSize: 24, fontWeight: '700' }}>{n}</Text>
                  <Text style={{ color: dark.ink, fontSize: 12, fontWeight: '600' }}>{label}</Text>
                </View>
              ))}
            </View>
            {o.use_soon.length > 0 && <Text style={s.h2}>{t('home.useSoon')}</Text>}
            {o.use_soon.map((i) => {
              const c = accents[expiryColour(i.days_left)];
              const k = expiryKey(i.days_left);
              return (
                <View key={i.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: 1, borderColor: dark.line, paddingTop: 9 }}>
                  <View style={{ width: 40, height: 40, borderRadius: radii.button, borderWidth: 1.5, borderColor: c, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name={i.icon} color={c} />
                  </View>
                  <View style={{ flex: 1 }}><Text style={s.text}>{i.product_name}</Text><Text style={s.muted}>{i.place_name}</Text></View>
                  {k && <Text style={{ backgroundColor: c, color: dark.ink, fontWeight: '700', fontSize: 12, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }}>{t(k.key, { count: k.count })}</Text>}
                </View>
              );
            })}
          </>
        )}
        {places.data && <Text style={s.h2}>{t('home.placesTitle')}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {places.data?.filter((p) => p.kind === 'place').map((p) => (
            <View key={p.id} style={{ width: '31.5%', backgroundColor: dark.surface, borderRadius: radii.card, borderWidth: 1, borderColor: dark.line, borderTopWidth: 3, borderTopColor: accents[p.colour], padding: 10, gap: 6 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Icon name={p.icon} size={20} color={accents[p.colour]} />
                <Text style={{ color: dark.text, fontSize: 18, fontWeight: '700' }}>{p.item_count}</Text>
              </View>
              <Text style={{ color: dark.text, fontSize: 13, fontWeight: '600' }}>{p.name}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
