import * as SecureStore from 'expo-secure-store';

/** The phone's secure storage for the server address and session token (unused on the web, which uses the cookie). */
export const storage = {
  get: (key: string) => SecureStore.getItemAsync(key),
  set: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  remove: (key: string) => SecureStore.deleteItemAsync(key),
};
