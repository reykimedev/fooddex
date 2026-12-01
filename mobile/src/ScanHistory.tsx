import { accents, dark, radii } from '@fooddex/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { onWeb } from './api';
import { addScan, loadScans, saveScans, scannedWhen, type ScanEntry } from './scanHistory';
import { storage } from './storage';
import { syncStorage } from './syncStorage';
import { Button, Glyph, s, Text } from './ui';

/** The same storage as the remembered answers in api.ts, so signing out forgets the history too. */
const keep = onWeb ? storage : syncStorage;

/** The codes scanned last on this device, shared by the Items and Check tabs (#226). */
export function useScanHistory() {
  const [list, setList] = useState<ScanEntry[]>([]);
  const latest = useRef<ScanEntry[]>([]);
  useEffect(() => {
    let live = true;
    loadScans(keep).then((l) => {
      if (!live) return;
      // A scan made before the copy loaded stays on top.
      latest.current = latest.current.reduceRight((acc, e) => addScan(acc, e), l);
      setList(latest.current);
    });
    return () => { live = false; };
  }, []);
  const change = useCallback((next: ScanEntry[]) => {
    latest.current = next;
    setList(next);
    void saveScans(keep, next);
  }, []);
  const record = useCallback((entry: Omit<ScanEntry, 'at'>) => change(addScan(latest.current, { ...entry, at: Date.now() })), [change]);
  const clear = useCallback(() => change([]), [change]);
  return { list, record, clear };
}

/** The history sheet's content: newest first, a tap opens the code again on the tab that is showing. */
export function ScanHistoryList({ list, onPick, onClear, onClose }: {
  list: ScanEntry[]; onPick: (code: string) => void; onClear: () => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const [now] = useState(() => Date.now()); // when the sheet opened
  return (
    <View style={{ gap: 12 }}>
      <View style={s.row}>
        <Text style={[s.h2, { flex: 1 }]}>{t('scanHistory.title')}</Text>
        <Button small kind="quiet" label={t('common.close')} onPress={onClose} />
      </View>
      {list.length === 0
        ? <Text style={s.muted}>{t('scanHistory.empty')}</Text>
        : <Text style={s.muted}>{t('scanHistory.hint')}</Text>}
      {list.map((e) => {
        const when = scannedWhen(e.at, now);
        return (
          <Pressable key={e.code} onPress={() => onPick(e.code)} accessibilityRole="button"
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: radii.card,
              backgroundColor: dark.ground, opacity: pressed ? 0.7 : 1 })}>
            <Glyph name={e.label ? 'qr' : 'scan'} size={22} color={e.name ? accents.mint : dark.faint} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontWeight: '700' }} numberOfLines={1}>{e.name ?? t('scanHistory.unknown')}</Text>
              <Text style={s.muted} numberOfLines={1}>
                {[e.label ? t('scanHistory.label') : e.code, t(when.key, when)].join(' · ')}
              </Text>
            </View>
            <Glyph name="next" size={18} color={dark.faint} />
          </Pressable>
        );
      })}
      {list.length > 0 && <Button small kind="quiet" icon="trash" label={t('scanHistory.clear')} onPress={onClear} />}
    </View>
  );
}
