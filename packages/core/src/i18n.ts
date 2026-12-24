/**
 * German and English texts shared by the app (i18next resources).
 * One file per area in i18n/, so changes to different areas never touch the same file.
 */
import * as common from './i18n/common.ts';
import * as home from './i18n/home.ts';
import * as list from './i18n/list.ts';
import * as stores from './i18n/stores.ts';
import * as account from './i18n/account.ts';
import * as places from './i18n/places.ts';
import * as dates from './i18n/dates.ts';
import * as scan from './i18n/scan.ts';
import * as scanHistory from './i18n/scanHistory.ts';
import * as searchHistory from './i18n/searchHistory.ts';
import * as sync from './i18n/sync.ts';
import * as items from './i18n/items.ts';
import * as autosave from './i18n/autosave.ts';
import * as categories from './i18n/categories.ts';
import * as filters from './i18n/filters.ts';
import * as prices from './i18n/prices.ts';
import * as history from './i18n/history.ts';
import * as favourites from './i18n/favourites.ts';
import * as repeat from './i18n/repeat.ts';
import * as offShare from './i18n/offShare.ts';
import * as reminders from './i18n/reminders.ts';
import * as cards from './i18n/cards.ts';
import * as crash from './i18n/crash.ts';

const areas = [common, home, list, stores, account, places, dates, scan, scanHistory, searchHistory, sync, items, autosave, categories, filters, prices, history, favourites, repeat, offShare, reminders, cards, crash];

export const resources = {
  en: { translation: Object.assign({}, ...areas.map((a) => a.en)) as Record<string, string> },
  de: { translation: Object.assign({}, ...areas.map((a) => a.de)) as Record<string, string> },
};

export type Locale = keyof typeof resources;

/** Key for an expiry label; pass `count` for 'expiry.days'. */
export function expiryKey(daysLeft: number | null): { key: string; count?: number } | null {
  if (daysLeft === null) return null;
  if (daysLeft < 0) return { key: 'expiry.gone' };
  if (daysLeft === 0) return { key: 'expiry.today' };
  if (daysLeft === 1) return { key: 'expiry.tomorrow' };
  return { key: 'expiry.days', count: daysLeft };
}
