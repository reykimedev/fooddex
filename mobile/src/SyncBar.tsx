import { accents, dark, radii, type Problem } from '@fooddex/core';
import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { engine } from './api';
import { Button, Sheet, SheetScroll, Text } from './ui';

export const useSyncStatus = () => useSyncExternalStore((cb) => engine.subscribe(cb), () => engine.status);

/**
 * A slim bar above the dock: nothing while all is synced; "Offline, 3 changes waiting" without
 * a connection; "2 changes not synced" when the server skipped some. Tap it for the list.
 */
export function SyncBar() {
  const { t } = useTranslation();
  const st = useSyncStatus();
  const [open, setOpen] = useState(false);
  const problems = st.problems.length;
  if (!problems && st.online !== false && !st.signedOut && !st.pending) return null;
  if (!problems && st.online !== false && !st.signedOut && st.pending && st.syncing) return null;
  const tone = problems ? accents.rose : st.online === false || st.signedOut ? accents.butter : accents.mint;
  const label = problems
    ? t('sync.problems', { count: problems })
    : st.signedOut
      ? t('sync.signedOut', { count: st.pending })
      : st.online === false
        ? st.pending
          ? t('sync.offlineWaiting', { count: st.pending })
          : t('sync.offline')
        : t('sync.waiting', { count: st.pending });
  return (
    <>
      <Pressable onPress={() => (problems ? setOpen(true) : void engine.sync())} accessibilityRole="button" accessibilityLabel={label}
        style={{ marginHorizontal: 14, marginBottom: 6, height: 32, borderRadius: radii.chip, backgroundColor: dark.surface, borderWidth: 1, borderColor: dark.line,
          flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tone }} />
        <Text style={{ fontSize: 13, fontWeight: '600', flex: 1 }} numberOfLines={1}>{label}</Text>
        {!problems && <Text style={{ fontSize: 12, color: dark.muted }}>{t('sync.retry')}</Text>}
      </Pressable>
      <Sheet open={open} onClose={() => setOpen(false)}>
        <Text style={{ fontSize: 18, fontWeight: '700' }}>{t('sync.sheetTitle')}</Text>
        <Text style={{ color: dark.muted, fontSize: 13 }}>{t('sync.sheetHint')}</Text>
        <SheetScroll style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 8 }}>
          {st.problems.map((p) => <ProblemRow key={p.action.id} problem={p} />)}
        </SheetScroll>
        <Button kind="quiet" label={t('sync.close')} onPress={() => setOpen(false)} />
      </Sheet>
    </>
  );
}

function ProblemRow({ problem: p }: { problem: Problem }) {
  const { t } = useTranslation();
  const what = 'name' in p.action.data && typeof p.action.data.name === 'string' ? p.action.data.name : t(`sync.types.${p.action.type.split('.')[0]}`);
  const why = p.result.code === 'deleted' ? t('sync.whyDeleted') : p.result.code === 'invalid' ? t('sync.whyInvalid') : t('sync.whyOther');
  return (
    <View style={{ borderRadius: radii.chip, backgroundColor: dark.ground, padding: 12, gap: 6 }}>
      <Text style={{ fontWeight: '700' }}>{what}</Text>
      <Text style={{ color: dark.muted, fontSize: 13 }}>{why}</Text>
      <Button small kind="outline" label={t('sync.dismiss')} onPress={() => void engine.dismissProblem(p.action.id)} />
    </View>
  );
}
