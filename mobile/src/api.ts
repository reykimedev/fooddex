import { createClient, createOfflineClient, SyncEngine, type Client } from '@fooddex/core';
import { Platform } from 'react-native';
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
  if (onWeb) return createClient('').me().then(() => true, () => false);
  state.serverUrl = (await storage.get('server')) ?? state.serverUrl;
  state.token = await storage.get('token');
  await engine.load();
  return !!state.token;
}

export async function saveSession(serverUrl: string, token: string | null): Promise<void> {
  if (onWeb) return; // the cookie is the session
  state.serverUrl = serverUrl.replace(/\/+$/, '');
  state.token = token;
  await storage.set('server', state.serverUrl);
  if (token) await storage.set('token', token);
  else {
    await storage.remove('token');
    // Signed out: the household's copy and any waiting changes leave the phone too.
    await engine.clear();
  }
}

export const serverUrl = () => (onWeb ? window.location.origin : state.serverUrl);

/** Straight to the server. Resolves the address on every call, so changing it at sign-in takes effect at once. */
const keys = Object.keys(createClient('')) as (keyof Client)[];
const online = Object.fromEntries(
  keys.map((key) => [key, (...args: unknown[]) =>
    (createClient(state.serverUrl, onWeb ? {} : { token: () => state.token })[key] as (...a: unknown[]) => unknown)(...args)]),
) as Client;

/** The phone's copy of the household, its queue of offline changes, and syncing both ways (never used in a browser). */
export const engine = new SyncEngine({
  storage: syncStorage,
  transport: { pull: (since) => online.syncPull(since), push: (actions) => online.syncPush(actions) },
});

/**
 * What the screens use. On the phone: answered from the copy, changes queued and sent when the server
 * is reachable. In a browser the web is online only, so it talks to the server directly.
 */
export const api: Client = onWeb ? online : createOfflineClient(online, engine);
