import { createClient } from '@fooddex/core';
import { Platform } from 'react-native';
import { storage } from './storage';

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
  return !!state.token;
}

export async function saveSession(serverUrl: string, token: string | null): Promise<void> {
  if (onWeb) return; // the cookie is the session
  state.serverUrl = serverUrl.replace(/\/+$/, '');
  state.token = token;
  await storage.set('server', state.serverUrl);
  if (token) await storage.set('token', token);
  else await storage.remove('token');
}

export const serverUrl = () => (onWeb ? window.location.origin : state.serverUrl);

/** Resolves the server address on every call, so changing it at sign-in takes effect at once. */
export const api = new Proxy({} as ReturnType<typeof createClient>, {
  get: (_t, key: string) => createClient(state.serverUrl, onWeb ? {} : { token: () => state.token })[key as keyof ReturnType<typeof createClient>],
});
