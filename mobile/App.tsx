import { SpaceGrotesk_400Regular, SpaceGrotesk_500Medium, SpaceGrotesk_600SemiBold, SpaceGrotesk_700Bold, useFonts } from '@expo-google-fonts/space-grotesk';
import { accents, brand, dark, radii, resources } from '@fooddex/core';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import i18n from 'i18next';
import { useEffect, useState } from 'react';
import { initReactI18next, useTranslation } from 'react-i18next';
import { AppState, Pressable, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, engine, loadSession } from './src/api';
import { HomeScreen } from './src/HomeScreen';
import { AccountScreen, HomieScreen, SearchScreen } from './src/HomieScreen';
import { ItemScreen } from './src/ItemScreen';
import { ListScreen } from './src/ListScreen';
import { LoginScreen } from './src/LoginScreen';
import { NavProvider, tabOf, useNav, type Route, type Tab } from './src/nav';
import { CheckScreen, PlaceScreen } from './src/PlaceScreen';
import { ScanScreen } from './src/ScanScreen';
import { SyncBar } from './src/SyncBar';
import { ChainScreen, StoreScreen, StoresScreen } from './src/StoresScreens';
import { Glyph, Text, type Glyph as G } from './src/ui';

const lng = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('de') ? 'de' : 'en';
i18n.use(initReactI18next).init({ resources, lng, fallbackLng: 'en', interpolation: { escapeValue: false } });
const queries = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5_000 } } });

export default function App() {
  const [fonts] = useFonts({ SpaceGrotesk_400Regular, SpaceGrotesk_500Medium, SpaceGrotesk_600SemiBold, SpaceGrotesk_700Bold });
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => { loadSession().then(setSignedIn); }, []);
  // A 401 from any call (session expired or revoked) brings back the sign-in screen.
  useEffect(() => queries.getQueryCache().subscribe((e) => {
    const err = e.query.state.error as { status?: number } | null;
    if (err?.status === 401) setSignedIn(false);
  }), []);
  useOfflineSync(!!signedIn, () => setSignedIn(false));
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queries}>
        <View style={{ flex: 1, backgroundColor: dark.ground }}>
          {fonts && signedIn === false && <LoginScreen onSignedIn={() => { queries.clear(); setSignedIn(true); }} />}
          {fonts && signedIn && (
            <NavProvider>
              <Screens onSignedOut={() => setSignedIn(false)} />
            </NavProvider>
          )}
          <StatusBar style="light" />
        </View>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

/**
 * Keeps the phone's copy fresh while signed in: at start, on coming back to the app, every 30 seconds,
 * and a second after each change. Screens re-read when the copy changes.
 */
function useOfflineSync(on: boolean, onSignedOut: () => void) {
  useEffect(() => {
    if (!on) return;
    const stamp = () => `${engine.cursor}/${engine.status.pending}/${engine.status.problems.length}`;
    let seen = stamp();
    let pending = engine.status.pending;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const off = engine.subscribe(() => {
      if (stamp() !== seen) {
        seen = stamp();
        void queries.invalidateQueries();
      }
      // The server refused the session: sign in again; waiting changes are kept and sent after.
      if (engine.status.signedOut) onSignedOut();
      if (engine.status.pending > pending) {
        clearTimeout(soon);
        soon = setTimeout(() => void engine.sync(), 1000);
      }
      pending = engine.status.pending;
    });
    void engine.sync();
    const every = setInterval(() => void engine.sync(), 30_000);
    const app = AppState.addEventListener('change', (st) => st === 'active' && void engine.sync());
    return () => { off(); clearInterval(every); clearTimeout(soon); app.remove(); };
  }, [on]);
}

function Screens({ onSignedOut }: { onSignedOut: () => void }) {
  const nav = useNav();
  const r = nav.route;
  return (
    <>
      <View style={{ flex: 1 }}><Screen route={r} onSignedOut={onSignedOut} /></View>
      {r.name !== 'scan' && <SyncBar />}
      {r.name !== 'scan' && <Dock />}
    </>
  );
}

function Screen({ route: r, onSignedOut }: { route: Route; onSignedOut: () => void }) {
  switch (r.name) {
    case 'home': return <HomeScreen />;
    case 'list': return <ListScreen />;
    case 'homie': return <HomieScreen />;
    case 'account': return <AccountScreen onSignedOut={onSignedOut} />;
    case 'scan': return <ScanScreen key={`${r.mode}-${r.placeId}`} mode={r.mode} placeId={r.placeId} />;
    case 'place': return <PlaceScreen key={r.id} id={r.id} />;
    case 'item': return <ItemScreen key={r.id} id={r.id} />;
    case 'search': return <SearchScreen />;
    case 'stores': return <StoresScreen />;
    case 'chain': return <ChainScreen key={r.id} id={r.id} />;
    case 'store': return <StoreScreen key={r.id} id={r.id} />;
    case 'check': return <CheckScreen key={r.placeId} placeId={r.placeId} />;
  }
}

/** Edge-to-edge dock, rounded only at the top: home, list, scan, Homie, you. */
function Dock() {
  const { t } = useTranslation();
  const nav = useNav();
  const bottom = useSafeAreaInsets().bottom;
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const active = tabOf(nav.stack);
  const item = (key: Tab, glyph: G, label: string) => {
    const on = active === key;
    return (
      <Pressable key={key} onPress={() => nav.tab(key)} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: on }}
        style={{ height: 44, paddingHorizontal: on ? 14 : 10, borderRadius: radii.button, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: on ? accents.mint : 'transparent' }}>
        <Glyph name={glyph} size={20} color={on ? brand.greenDeep : dark.muted} />
        {on && <Text style={{ color: brand.greenDeep, fontWeight: '700', fontSize: 14 }}>{label}</Text>}
      </Pressable>
    );
  };
  const initial = (me.data?.user.display_name ?? '?').trim().charAt(0).toUpperCase();
  return (
    <View style={{ paddingTop: 10, paddingBottom: Math.max(bottom, 10), paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      backgroundColor: dark.bar, borderTopWidth: 1, borderColor: dark.barLine, borderTopLeftRadius: radii.bar, borderTopRightRadius: radii.bar }}>
      {item('home', 'home', t('nav.home'))}
      {item('list', 'list', t('nav.list'))}
      <Pressable onPress={() => nav.go({ name: 'scan', mode: 'add' })} accessibilityRole="button" accessibilityLabel={t('nav.scan')}
        style={({ pressed }) => ({ width: 54, height: 54, borderRadius: radii.card, backgroundColor: dark.text, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
        <Glyph name="scan" size={24} color={dark.ink} />
      </Pressable>
      {item('homie', 'grid', t('nav.homie'))}
      <Pressable onPress={() => nav.tab('account')} accessibilityRole="tab" accessibilityLabel={t('nav.account')} accessibilityState={{ selected: active === 'account' }}
        style={{ width: 36, height: 36, borderRadius: radii.button, backgroundColor: accents.lilac, alignItems: 'center', justifyContent: 'center', borderWidth: active === 'account' ? 2 : 0, borderColor: dark.text }}>
        <Text style={{ color: dark.ink, fontWeight: '700' }}>{initial}</Text>
      </Pressable>
    </View>
  );
}
