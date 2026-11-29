import Storage from 'expo-sqlite/kv-store';
import type { SyncStorage } from '@fooddex/core';

/** The phone's copy of the household and its queue of changes live in SQLite (app-private storage). */
export const syncStorage: SyncStorage = {
  get: (key) => Storage.getItem(key),
  set: (key, value) => Storage.setItem(key, value),
  remove: (key) => Storage.removeItem(key),
};
