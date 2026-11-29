import { accents, brand, dark, radii, resources } from '@fooddex/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import i18n from 'i18next';
import { useEffect, useState } from 'react';
import { initReactI18next, useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { loadSession } from './src/api';
import { HomeScreen } from './src/HomeScreen';
import { ListScreen } from './src/ListScreen';
import { LoginScreen } from './src/LoginScreen';

const lng = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('de') ? 'de' : 'en';
i18n.use(initReactI18next).init({ resources, lng, fallbackLng: 'en', interpolation: { escapeValue: false } });
const queries = new QueryClient();

type Tab = 'home' | 'list';

export default function App() {
  const [tab, setTab] = useState<Tab>('home');
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => { loadSession().then(setSignedIn); }, []);
  // A 401 from any call (session expired or revoked) brings back the sign-in screen.
  useEffect(() => queries.getQueryCache().subscribe((e) => {
    const err = e.query.state.error as { status?: number } | null;
    if (err?.status === 401) setSignedIn(false);
  }), []);
  return (
    <QueryClientProvider client={queries}>
      <View style={{ flex: 1, backgroundColor: dark.ground }}>
        {signedIn === false && <LoginScreen onSignedIn={() => { queries.clear(); setSignedIn(true); }} />}
        {signedIn && (tab === 'home' ? <HomeScreen /> : <ListScreen />)}
        {signedIn && <Dock tab={tab} onTab={setTab} />}
        <StatusBar style="light" />
      </View>
    </QueryClientProvider>
  );
}

/** Edge-to-edge dock, rounded only at the top. Scanning comes with expo-camera in the next step. */
function Dock({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  const { t } = useTranslation();
  const item = (key: Tab, label: string) => (
    <Pressable onPress={() => onTab(key)} style={{ height: 40, paddingHorizontal: 14, borderRadius: radii.button, justifyContent: 'center', backgroundColor: tab === key ? accents.mint : 'transparent' }}>
      <Text style={{ color: tab === key ? brand.greenDeep : dark.muted, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 76, paddingBottom: 8, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', backgroundColor: dark.bar, borderTopWidth: 1, borderColor: dark.barLine, borderTopLeftRadius: radii.bar, borderTopRightRadius: radii.bar }}>
      {item('home', t('nav.home'))}
      <View style={{ width: 52, height: 52, borderRadius: radii.card, backgroundColor: dark.text, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: dark.ink, fontWeight: '700' }}>{t('nav.scan')}</Text>
      </View>
      {item('list', t('nav.list'))}
    </View>
  );
}
