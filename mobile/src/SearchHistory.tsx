import { dark, radii } from '@fooddex/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { onWeb } from './api';
import { addSearch, changeSearches, loadSearches, removeSearch, type SearchArea, type SearchEntry } from './searchHistory';
import { storage } from './storage';
import { syncStorage } from './syncStorage';
import { Glyph, Text } from './ui';

/** The same storage as the remembered answers in api.ts, so signing out forgets the history too. */
const keep = onWeb ? storage : syncStorage;
/** How long a search rests before it counts: long enough that the letters on the way there don't. */
const SETTLED_MS = 1500;
/** Changes are written one after the other, so a quick second search never undoes the first. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * The searches made last in one search field, on this device (#230). Pass the field's text: once it
 * rests for a moment it is kept. `record` keeps it at once (Enter, or a result opened).
 */
export function useSearchHistory(area: SearchArea, q: string) {
  const [list, setList] = useState<SearchEntry[]>([]);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    loadSearches(keep).then((all) => { if (live.current) setList(all[area] ?? []); });
    return () => { live.current = false; };
  }, [area]);
  const change = useCallback((fn: (l: SearchEntry[]) => SearchEntry[]) => {
    const next = queue.then(() => changeSearches(keep, area, fn));
    queue = next.catch(() => undefined);
    next.then((l) => { if (live.current) setList(l); }, () => undefined);
  }, [area]);
  const record = useCallback((text: string) => change((l) => addSearch(l, text, Date.now())), [change]);
  const remove = useCallback((text: string) => change((l) => removeSearch(l, text)), [change]);
  const clear = useCallback(() => change(() => []), [change]);
  useEffect(() => {
    if (!q.trim()) return;
    const timer = setTimeout(() => record(q), SETTLED_MS);
    return () => clearTimeout(timer);
  }, [q, record]);
  // A result opened before the search rested still counts: leaving the screen keeps what was typed.
  const latest = useRef(q);
  useEffect(() => { latest.current = q; }, [q]);
  useEffect(() => () => { if (latest.current.trim()) record(latest.current); }, [record]);
  return { list, record, remove, clear };
}

/**
 * The recent searches as one row of chips, for while the field is empty: a tap searches again, a long
 * press forgets that one, Clear forgets them all. Shows nothing until there is a search to show.
 */
export function RecentSearches({ history, onPick }: { history: ReturnType<typeof useSearchHistory>; onPick: (q: string) => void }) {
  const { t } = useTranslation();
  if (history.list.length === 0) return null;
  const chip = { height: 36, paddingHorizontal: 12, borderRadius: radii.chip, flexDirection: 'row', alignItems: 'center', gap: 6 } as const;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: dark.muted, fontSize: 12, fontWeight: '700' }}>{t('searchHistory.title')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
        {history.list.map((e) => (
          <Pressable key={e.q} onPress={() => onPick(e.q)} onLongPress={() => history.remove(e.q)} delayLongPress={400}
            accessibilityRole="button" accessibilityLabel={t('searchHistory.again', { q: e.q })} accessibilityHint={t('searchHistory.removeHint')}
            style={({ pressed }) => [chip, { backgroundColor: dark.surface, borderWidth: 1, borderColor: dark.line, opacity: pressed ? 0.7 : 1 }]}>
            <Glyph name="history" size={15} color={dark.muted} />
            <Text style={{ fontSize: 14, fontWeight: '600' }} numberOfLines={1}>{e.q}</Text>
          </Pressable>
        ))}
        <Pressable onPress={history.clear} accessibilityRole="button" accessibilityLabel={t('searchHistory.clear')}
          style={({ pressed }) => [chip, { opacity: pressed ? 0.7 : 1 }]}>
          <Glyph name="trash" size={15} color={dark.muted} />
          <Text style={{ fontSize: 14, color: dark.muted }}>{t('searchHistory.clearShort')}</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}
