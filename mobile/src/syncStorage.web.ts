import type { SyncStorage } from '@fooddex/core';

/** Browser previews of the app (expo start --web) keep the copy in localStorage. */
export const syncStorage: SyncStorage = {
  get: async (key) => localStorage.getItem(key),
  set: async (key, value) => localStorage.setItem(key, value),
  remove: async (key) => localStorage.removeItem(key),
};
