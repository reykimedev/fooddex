import { createClient } from '@fooddex/core';

/**
 * The household server. Set EXPO_PUBLIC_FOODDEX_URL when building (for example http://fooddex.local:8000).
 * A settings screen to change it in the app comes with sign-in.
 */
export const serverUrl = process.env.EXPO_PUBLIC_FOODDEX_URL ?? 'http://10.0.2.2:8000';
export const api = createClient(serverUrl);
