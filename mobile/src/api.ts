import { createClient, createOfflineClient, SyncEngine, type Client, type SignedIn } from '@fooddex/core';
import i18n from 'i18next';
import { Platform } from 'react-native';
import { createPhotoKeeper } from './photos';
import { forgetRemembered, keepAnswer, remembered } from './remember';
import { storage } from './storage';
import { syncStorage } from './syncStorage';

/** In a browser the app is served by the household server itself and signs in with its HttpOnly cookie. */
export const onWeb = Platform.OS === 'web';

/**
 * On the phone, the household server and the session token live in secure storage (see storage.ts).
 * The default server address comes from EXPO_PUBLIC_FOODDEX_URL at build time.
 */
const state = {
  serverUrl: onWeb ? '' : (process.env.EXPO_PUBLIC_FOODDEX_URL ?? 'http://10.0.2.2:8000'),
  token: null as string | null,
};

export async function loadSession(): Promise<boolean> {
  await loadLanguage();
  if (onWeb) return createClient('').me().then(() => true, () => false);
  state.serverUrl = (await storage.get('server')) ?? state.serverUrl;
  state.token = await storage.get('token');
  await (copyLoaded ??= engine.load());
  await photos.load();
  return !!state.token;
}

/** The copy is read from storage once: the app and the background check (reminders, #260) share it. */
let copyLoaded: Promise<void> | null = null;

/** `user` comes from signing in: kept at once, so the avatar has your initial before the server answers again. */
export async function saveSession(serverUrl: string, token: string | null, user?: SignedIn['user']): Promise<void> {
  if (user) await keepAnswer(onWeb ? storage : syncStorage, 'me', { user });
  if (onWeb) {
    if (!token && !user) await forgetRemembered(storage); // signed out: forget who was signed in
    return; // the cookie is the session
  }
  state.serverUrl = serverUrl.replace(/\/+$/, '');
  state.token = token;
  // An empty address means "pick a server next": the sign-in screen opens with the field empty.
  if (state.serverUrl) await storage.set('server', state.serverUrl);
  else await storage.remove('server');
  if (token) {
    await storage.set('token', token);
    await rememberServer(state.serverUrl);
  }
  else {
    await storage.remove('token');
    // Signed out: the household's copy, any waiting changes and who was signed in leave the phone too.
    await engine.clear();
    await photos.clear();
    await forgetRemembered(syncStorage);
  }
}

export const serverUrl = () => (onWeb ? window.location.origin : state.serverUrl);

/** Straight to the server. Resolves the address on every call, so changing it at sign-in takes effect at once. */
const keys = Object.keys(createClient('')) as (keyof Client)[];
const online = Object.fromEntries(
  keys.map((key) => [key, (...args: unknown[]) =>
    (createClient(state.serverUrl, onWeb ? {} : { token: () => state.token })[key] as (...a: unknown[]) => unknown)(...args)]),
) as Client;

/** Sync requests give up after this long, so a hanging one cannot keep the last "connected" standing or block the next try. */
const SYNC_TIMEOUT_MS = 30_000;
const syncClient = () => createClient(state.serverUrl, { token: () => state.token, timeoutMs: SYNC_TIMEOUT_MS });

/** The phone's copy of the household, its queue of offline changes, and syncing both ways (never used in a browser). */
export const engine = new SyncEngine({
  storage: syncStorage,
  transport: { pull: (since) => syncClient().syncPull(since), push: (actions) => syncClient().syncPush(actions) },
});

/** Product photos kept on the phone and sent when the server is reachable (#262). */
const photos = createPhotoKeeper(syncStorage);
if (!onWeb) {
  // After each sync that reached the server: send waiting photos, download new ones.
  let synced: string | null = null;
  engine.subscribe(() => {
    const st = engine.status;
    if (st.online && !st.syncing && st.lastSync && st.lastSync !== synced) {
      synced = st.lastSync;
      void photos.afterSync(engine, online);
    }
  });
}

/**
 * What the screens use. On the phone: answered from the copy, changes queued and sent when the server
 * is reachable. In a browser the web is online only, so it talks to the server directly.
 */
const client: Client = onWeb
  ? online
  : createOfflineClient(online, engine, {
    me: async () => (await api.me()).user, // remembered, so it works offline
    keep: syncStorage, // Open Prices answers, for prices offline (#259)
    photos: { uri: photos.uri, keep: photos.keep },
  });

/** A new name is kept at once too. */
const keepsMe = <A extends unknown[], R extends Pick<SignedIn, 'user'>>(keep: typeof syncStorage, f: (...a: A) => Promise<R>) => async (...a: A) => {
  const r = await f(...a);
  await keepAnswer(keep, 'me', { user: r.user });
  return r;
};

/**
 * Who you are is remembered (the phone's app storage, or the browser's), so the avatar and account still
 * show your name offline and on a slow network, not "?". The phone also keeps your household and cards.
 */
const keep = onWeb ? storage : syncStorage;
export const api: Client = {
  ...client,
  updateMe: keepsMe(keep, client.updateMe),
  me: remembered(keep, 'me', client.me),
  ...(onWeb ? {} : {
    members: remembered(syncStorage, 'members', client.members),
    devices: remembered(syncStorage, 'devices', client.devices),
    // Store cards show at the till without signal too (#55).
    cards: remembered(syncStorage, 'cards', client.cards),
  }),
};

/** Servers this phone has signed in to, newest first, so switching back is one tap. */
export async function knownServers(): Promise<string[]> {
  if (onWeb) return [];
  try {
    const v = JSON.parse((await storage.get('servers')) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function rememberServer(url: string): Promise<void> {
  const list = [url, ...(await knownServers()).filter((u) => u !== url)].slice(0, 5);
  await storage.set('servers', JSON.stringify(list));
}

export async function forgetServer(url: string): Promise<void> {
  await storage.set('servers', JSON.stringify((await knownServers()).filter((u) => u !== url)));
}

/** The app's language: the phone's (or browser's) unless picked in the settings. */
export type Language = 'system' | 'de' | 'en';
const systemLanguage = () => (Intl.DateTimeFormat().resolvedOptions().locale.startsWith('de') ? 'de' : 'en');

export async function loadLanguage(): Promise<Language> {
  const v = await storage.get('language').catch(() => null);
  const lang: Language = v === 'de' || v === 'en' ? v : 'system';
  await i18n.changeLanguage(lang === 'system' ? systemLanguage() : lang);
  return lang;
}

export async function saveLanguage(lang: Language): Promise<void> {
  if (lang === 'system') await storage.remove('language');
  else await storage.set('language', lang);
  await i18n.changeLanguage(lang === 'system' ? systemLanguage() : lang);
}
