import { createClient } from '@fooddex/core';

/** The web app is served by the backend, so the API is on the same origin. */
export const api = createClient('');
