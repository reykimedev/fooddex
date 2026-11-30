import { accents, dark, radii } from '@fooddex/core';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { onWeb } from './api';
import { useSyncStatus } from './SyncBar';
import { Text } from './ui';

/** The phone: the last sync could not reach the server. The browser: it says it has no network. */
export function useOffline(): boolean {
  const sync = useSyncStatus();
  const [browserOffline, setBrowserOffline] = useState(() => onWeb && typeof navigator !== 'undefined' && navigator.onLine === false);
  useEffect(() => {
    if (!onWeb || typeof window === 'undefined') return;
    const update = () => setBrowserOffline(navigator.onLine === false);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  return onWeb ? browserOffline : sync.online === false;
}

/** Your initial on lilac; a butter dot at its corner while offline (the sync bar's offline colour). */
export function Avatar({ name, size = 36, ring = false }: { name?: string | null; size?: number; ring?: boolean }) {
  const { t } = useTranslation();
  const offline = useOffline();
  const initial = (name ?? '?').trim().charAt(0).toUpperCase() || '?';
  const dot = Math.round(size * 0.34);
  return (
    <View accessibilityLabel={offline ? t('account.offline', { name: name ?? '' }) : undefined}
      style={{ width: size, height: size, borderRadius: size > 40 ? radii.card : radii.button, backgroundColor: accents.lilac, alignItems: 'center', justifyContent: 'center',
        borderWidth: ring ? 2 : 0, borderColor: dark.text }}>
      <Text style={{ color: dark.ink, fontWeight: '700', fontSize: size > 40 ? 22 : undefined }}>{initial}</Text>
      {offline && (
        <View testID="avatar-offline" style={{ position: 'absolute', right: -3, bottom: -3, width: dot, height: dot, borderRadius: dot / 2,
          backgroundColor: accents.butter, borderWidth: 2, borderColor: dark.bar }} />
      )}
    </View>
  );
}
