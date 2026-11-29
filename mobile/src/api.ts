import { createClient } from '@fooddex/core';
import * as SecureStore from 'expo-secure-store';

/**
 * The household server and the session token live in the phone's secure storage.
 * The default server address comes from EXPO_PUBLIC_FOODDEX_URL at build time.
 */
const state = {
  serverUrl: process.env.EXPO_PUBLIC_FOODDEX_URL ?? 'http://10.0.2.2:8000',
  token: null as string | null,
};

export async function loadSession(): Promise<boolean> {
  state.serverUrl = (await SecureStore.getItemAsync('server')) ?? state.serverUrl;
  state.token = await SecureStore.getItemAsync('token');
  return !!state.token;
}

export async function saveSession(serverUrl: string, token: string | null): Promise<void> {
  state.serverUrl = serverUrl.replace(/\/+$/, '');
  state.token = token;
  await SecureStore.setItemAsync('server', state.serverUrl);
  if (token) await SecureStore.setItemAsync('token', token);
  else await SecureStore.deleteItemAsync('token');
}

export const serverUrl = () => state.serverUrl;

/** Resolves the server address on every call, so changing it at sign-in takes effect at once. */
export const api = new Proxy({} as ReturnType<typeof createClient>, {
  get: (_t, key: string) => createClient(state.serverUrl, { token: () => state.token })[key as keyof ReturnType<typeof createClient>],
});
