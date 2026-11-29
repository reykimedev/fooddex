/** German and English texts shared by the web and Android apps (i18next resources). */
export const resources = {
  en: {
    translation: {
      'nav.home': 'Home',
      'nav.list': 'List',
      'nav.scan': 'Scan',
      'nav.homie': 'Homie',
      'home.thisWeek': 'This week',
      'home.toUseUp': 'to use up',
      'home.summary': '{{low}} running low · {{list}} on the list',
      'home.items': 'items',
      'home.onList': 'on the list',
      'home.places': 'places',
      'home.useSoon': 'Use soon',
      'home.placesTitle': 'Places',
      'home.allFine': 'all fine',
      'home.expiring_one': '{{count}} expiring',
      'home.expiring_other': '{{count}} expiring',
      'home.empty': 'Nothing at home yet. Scan a barcode to add the first item.',
      'expiry.today': 'Today',
      'expiry.tomorrow': 'Tomorrow',
      'expiry.days': '{{count}} days',
      'expiry.gone': 'Expired',
      'list.title': 'Shopping',
      'list.left': '{{count}} left',
      'list.add': 'Add',
      'list.addPlaceholder': 'Add an item',
      'list.notePlaceholder': 'Note: type, amount',
      'list.sortedFor': 'Sorted for this branch',
      'list.noStore': 'No store yet: sorted A to Z',
      'list.clearDone': 'Clear ticked',
      'list.empty': 'The list is empty. Add what you need, or use up the last one at home.',
      'list.reason.used_up': 'Last one used',
      'list.reason.restock': 'Below minimum',
      'common.loading': 'Loading…',
      'common.error': 'Something went wrong. Try again.',
    },
  },
  de: {
    translation: {
      'nav.home': 'Zuhause',
      'nav.list': 'Liste',
      'nav.scan': 'Scannen',
      'nav.homie': 'Homie',
      'home.thisWeek': 'Diese Woche',
      'home.toUseUp': 'aufbrauchen',
      'home.summary': '{{low}} werden knapp · {{list}} auf der Liste',
      'home.items': 'Artikel',
      'home.onList': 'auf der Liste',
      'home.places': 'Orte',
      'home.useSoon': 'Bald aufbrauchen',
      'home.placesTitle': 'Orte',
      'home.allFine': 'alles gut',
      'home.expiring_one': '{{count}} läuft ab',
      'home.expiring_other': '{{count}} laufen ab',
      'home.empty': 'Noch nichts erfasst. Scanne einen Strichcode für den ersten Artikel.',
      'expiry.today': 'Heute',
      'expiry.tomorrow': 'Morgen',
      'expiry.days': '{{count}} Tage',
      'expiry.gone': 'Abgelaufen',
      'list.title': 'Einkauf',
      'list.left': 'noch {{count}}',
      'list.add': 'Hinzufügen',
      'list.addPlaceholder': 'Artikel hinzufügen',
      'list.notePlaceholder': 'Notiz: Sorte, Menge',
      'list.sortedFor': 'Sortiert für diese Filiale',
      'list.noStore': 'Noch kein Laden: A bis Z sortiert',
      'list.clearDone': 'Abgehakte entfernen',
      'list.empty': 'Die Liste ist leer. Füge hinzu, was fehlt, oder brauche zuhause das Letzte auf.',
      'list.reason.used_up': 'Letztes aufgebraucht',
      'list.reason.restock': 'Unter Mindestbestand',
      'common.loading': 'Lädt…',
      'common.error': 'Etwas ist schiefgelaufen. Versuche es nochmals.',
    },
  },
} as const;

export type Locale = keyof typeof resources;

/** Key for an expiry label; pass `count` for 'expiry.days'. */
export function expiryKey(daysLeft: number | null): { key: string; count?: number } | null {
  if (daysLeft === null) return null;
  if (daysLeft < 0) return { key: 'expiry.gone' };
  if (daysLeft === 0) return { key: 'expiry.today' };
  if (daysLeft === 1) return { key: 'expiry.tomorrow' };
  return { key: 'expiry.days', count: daysLeft };
}
