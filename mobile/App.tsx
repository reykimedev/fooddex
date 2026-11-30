import { SpaceGrotesk_400Regular, SpaceGrotesk_500Medium, SpaceGrotesk_600SemiBold, SpaceGrotesk_700Bold, useFonts } from '@expo-google-fonts/space-grotesk';
import { accents, brand, dark, radii, resources, watchChanges } from '@fooddex/core';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import i18n from 'i18next';
import { useEffect, useState } from 'react';
import { initReactI18next, useTranslation } from 'react-i18next';
import { AppState, Pressable, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, engine, loadSession, onWeb } from './src/api';
import { HomeScreen } from './src/HomeScreen';
import { AccountScreen } from './src/AccountScreen';
import { HomieScreen, SearchScreen } from './src/HomieScreen';
import { ItemScreen } from './src/ItemScreen';
import { ListScreen } from './src/ListScreen';
import { LoginScreen } from './src/LoginScreen';
import { NavProvider, tabOf, useNav, type Route, type Tab } from './src/nav';
import { CheckScreen, PlaceScreen } from './src/PlaceScreen';
import { ScanScreen } from './src/ScanScreen';
import { SyncBar } from './src/SyncBar';
import { CatalogScreen, TypeScreen } from './src/TypeScreen';
import { LabelLinkScreen, LabelsScreen } from './src/LabelsScreen';
import { useReminderNotifications } from './src/notify';
import { RemindersScreen } from './src/RemindersScreen';
import { BrandsScreen, ChainScreen, StoreScreen, StoresScreen } from './src/StoresScreens';
import { AboveKeyboard, Glyph, SheetHost, Text, useKeyboardHeight, useWide, type Glyph as G } from './src/ui';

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
  useLiveUpdates(!!signedIn);
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queries}>
        <View style={{ flex: 1, backgroundColor: dark.ground }}>
          {fonts && signedIn === false && (
            <View style={{ flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center' }}>
              <AboveKeyboard><LoginScreen onSignedIn={() => { queries.clear(); setSignedIn(true); }} /></AboveKeyboard>
            </View>
          )}
          {fonts && signedIn && (
            <NavProvider>
              <SheetHost><Screens onSignedOut={() => setSignedIn(false)} /></SheetHost>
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
    if (!on || onWeb) return; // the web is online only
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

/**
 * Live updates: while the app is open, wait for the household to change and show it within a second.
 * The phone pulls into its copy; the web reloads what the screens show. Paused in the background.
 */
function useLiveUpdates(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let seen = -1; // the web's last counter; -1 until the first answer
    const start = () => watchChanges({
      wait: (since) => api.syncWait(since),
      cursor: () => (onWeb ? seen : engine.cursor),
      onChange: async (cursor) => {
        if (!onWeb) return engine.sync();
        if (seen >= 0) await queries.invalidateQueries();
        seen = cursor;
      },
    });
    let stop: (() => void) | null = AppState.currentState === 'background' ? null : start();
    const app = AppState.addEventListener('change', (st) => {
      if (st === 'active' && !stop) stop = start();
      if (st === 'background' && stop) { stop(); stop = null; }
    });
    return () => { stop?.(); app.remove(); };
  }, [on]);
}

/** Pages of tiles that use a wide window's width (#94); the rest stay a readable column. */
const GRID_PAGES = new Set<Route['name']>(['home', 'list', 'catalog']);

function Screens({ onSignedOut }: { onSignedOut: () => void }) {
  const nav = useNav();
  const r = nav.route;
  const typing = useKeyboardHeight() > 0;
  useReminderNotifications(true, () => nav.go({ name: 'reminders' }));
  // The scanner places its own sheets above the keyboard.
  const own = r.name === 'scan';
  if (useWide()) {
    return (
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <Sidebar />
        <View style={{ flex: 1, alignItems: 'center' }}>
          <View style={{ flex: 1, width: '100%', maxWidth: GRID_PAGES.has(r.name) ? 1240 : 760 }}><AboveKeyboard off={own}><Screen route={r} onSignedOut={onSignedOut} /></AboveKeyboard></View>
        </View>
      </View>
    );
  }
  return (
    <>
      {/* While typing, the screen fills the space above the keyboard and the dock steps aside. */}
      <AboveKeyboard off={own}><Screen route={r} onSignedOut={onSignedOut} /></AboveKeyboard>
      {!own && !typing && <SyncBar />}
      {!own && !typing && <Dock />}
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
    case 'brands': return <BrandsScreen />;
    case 'chain': return <ChainScreen key={r.id} id={r.id} />;
    case 'store': return <StoreScreen key={r.id} id={r.id} />;
    case 'check': return <CheckScreen key={r.placeId} placeId={r.placeId} />;
    case 'catalog': return <CatalogScreen />;
    case 'type': return <TypeScreen key={r.id} id={r.id} />;
    case 'labels': return <LabelsScreen />;
    case 'reminders': return <RemindersScreen />;
    case 'label': return <LabelLinkScreen key={r.code} code={r.code} />;
  }
}

/** Edge-to-edge dock, rounded only at the top: icons only, the scan button in the middle, you at the end. */
function Dock() {
  const { t } = useTranslation();
  const nav = useNav();
  const bottom = useSafeAreaInsets().bottom;
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const active = tabOf(nav.stack);
  const item = (key: Tab, glyph: G, label: string) => {
    const on = active === key;
    return (
      <Pressable key={key} onPress={() => nav.tab(key)} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: on }} hitSlop={4}
        style={{ width: 44, height: 44, borderRadius: radii.button, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? accents.mint : 'transparent' }}>
        <Glyph name={glyph} size={22} color={on ? brand.greenDeep : dark.muted} />
      </Pressable>
    );
  };
  const initial = (me.data?.user.display_name ?? '?').trim().charAt(0).toUpperCase();
  return (
    <View style={{ paddingTop: 10, paddingBottom: Math.max(bottom, 10), paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      backgroundColor: dark.bar, borderTopWidth: 1, borderColor: dark.barLine, borderTopLeftRadius: radii.bar, borderTopRightRadius: radii.bar }}>
      {item('home', 'home', t('nav.home'))}
      {item('list', 'list', t('nav.list'))}
      {item('catalog', 'book', t('homie.catalog'))}
      <Pressable onPress={() => nav.go({ name: 'scan', mode: 'add' })} accessibilityRole="button" accessibilityLabel={t('nav.scan')}
        style={({ pressed }) => ({ width: 52, height: 52, borderRadius: radii.card, backgroundColor: dark.text, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
        <Glyph name="scan" size={24} color={dark.ink} />
      </Pressable>
      {item('stores', 'store', t('homie.stores'))}
      {item('homie', 'grid', t('nav.homie'))}
      <Pressable onPress={() => nav.tab('account')} accessibilityRole="tab" accessibilityLabel={t('nav.account')} accessibilityState={{ selected: active === 'account' }}
        style={{ width: 36, height: 36, borderRadius: radii.button, backgroundColor: accents.lilac, alignItems: 'center', justifyContent: 'center', borderWidth: active === 'account' ? 2 : 0, borderColor: dark.text }}>
        <Text style={{ color: dark.ink, fontWeight: '700' }}>{initial}</Text>
      </Pressable>
    </View>
  );
}

/** The dock's places as a side menu, for wide windows. */
function Sidebar() {
  const { t } = useTranslation();
  const nav = useNav();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const active = tabOf(nav.stack);
  const at = nav.route.name;
  const item = (key: string, glyph: G, label: string, on: boolean, go: () => void) => (
    <Pressable key={key} onPress={go} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: on }}
      style={({ pressed }) => ({ height: 44, paddingHorizontal: 12, borderRadius: radii.button, flexDirection: 'row', alignItems: 'center', gap: 12,
        backgroundColor: on ? accents.mint : pressed ? dark.surface : 'transparent' })}>
      <Glyph name={glyph} size={20} color={on ? brand.greenDeep : dark.muted} />
      <Text style={{ color: on ? brand.greenDeep : dark.text, fontWeight: on ? '700' : '500', fontSize: 15 }}>{label}</Text>
    </Pressable>
  );
  const u = me.data?.user;
  const initial = (u?.display_name ?? '?').trim().charAt(0).toUpperCase();
  return (
    <View style={{ width: 248, backgroundColor: dark.bar, borderRightWidth: 1, borderColor: dark.barLine, borderTopRightRadius: radii.bar, borderBottomRightRadius: radii.bar,
      paddingHorizontal: 14, paddingTop: 26, paddingBottom: 18, gap: 4 }}>
      <Text style={{ fontSize: 24, fontWeight: '700', letterSpacing: -0.8, paddingHorizontal: 12, marginBottom: 18 }}>
        fooddex<Text style={{ color: accents.mint }}>.</Text>
      </Text>
      <Pressable onPress={() => nav.go({ name: 'scan', mode: 'add' })} accessibilityRole="button" accessibilityLabel={t('nav.scan')}
        style={({ pressed }) => ({ height: 48, borderRadius: radii.button, backgroundColor: dark.text, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
          marginBottom: 14, opacity: pressed ? 0.85 : 1 })}>
        <Glyph name="scan" size={20} color={dark.ink} />
        <Text style={{ color: dark.ink, fontWeight: '700', fontSize: 15 }}>{t('nav.scan')}</Text>
      </Pressable>
      {item('home', 'home', t('nav.home'), active === 'home' && at !== 'search', () => nav.tab('home'))}
      {item('list', 'list', t('nav.list'), active === 'list', () => nav.tab('list'))}
      {item('catalog', 'book', t('homie.catalog'), active === 'catalog', () => nav.tab('catalog'))}
      {item('stores', 'store', t('homie.stores'), active === 'stores', () => nav.tab('stores'))}
      {item('homie', 'grid', t('nav.homie'), active === 'homie', () => nav.tab('homie'))}
      {item('search', 'search', t('search.title'), at === 'search', () => nav.go({ name: 'search' }))}
      <View style={{ flex: 1 }} />
      <Pressable onPress={() => nav.tab('account')} accessibilityRole="tab" accessibilityLabel={t('nav.account')} accessibilityState={{ selected: active === 'account' }}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: radii.button,
          backgroundColor: active === 'account' || pressed ? dark.surface : 'transparent' })}>
        <View style={{ width: 36, height: 36, borderRadius: radii.button, backgroundColor: accents.lilac, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: dark.ink, fontWeight: '700' }}>{initial}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '700' }} numberOfLines={1}>{u?.display_name ?? ''}</Text>
          <Text style={{ color: dark.muted, fontSize: 12 }}>{t('nav.account')}</Text>
        </View>
      </Pressable>
    </View>
  );
}
