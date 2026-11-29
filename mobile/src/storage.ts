import * as SecureStore from 'expo-secure-store';

/** Session storage: the phone's secure storage (storage.web.ts stands in for browser previews). */
export const storage = {
  get: (key: string) => SecureStore.getItemAsync(key),
  set: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  remove: (key: string) => SecureStore.deleteItemAsync(key),
};
