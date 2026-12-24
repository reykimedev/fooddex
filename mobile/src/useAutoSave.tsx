import { accents } from '@fooddex/core';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Pressable, View } from 'react-native';
import { AutoSave, type SaveState } from './autosave';
import { Button, s, Text } from './ui';

/** Typed text is saved once the typing pauses this long. */
export const TYPING_MS = 600;

/** Autosave for a form (see AutoSave). Closing the form, or leaving the app, sends what is still waiting. */
export function useAutoSave<P extends object>(save: (patch: Partial<P>) => Promise<unknown>) {
  const [state, setState] = useState<SaveState>('idle');
  // The form is keyed by what it edits, so the first `save` stays the right one.
  const [auto] = useState(() => new AutoSave<P>(save, setState));
  useEffect(() => {
    const sub = AppState.addEventListener('change', (now) => { if (now !== 'active') void auto.flush(); });
    return () => { sub.remove(); void auto.flush(); };
  }, [auto]);
  return { auto, state };
}

/** The foot of a form that saves by itself: how the last change is doing, and a button to close. */
export function AutoSaveFoot({ state, noName, onRetry, onDone }: { state: SaveState; noName: boolean; onRetry: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const failed = state === 'failed' && !noName;
  const text = noName ? 'autosave.noName' : state === 'idle' ? 'autosave.hint' : `autosave.${state}`;
  return (
    <View style={{ gap: 10 }}>
      <View style={[s.row, { justifyContent: 'center', gap: 10 }]}>
        <Text accessibilityLiveRegion="polite" style={[s.muted, failed && { color: accents.rose }]}>{t(text)}</Text>
        {failed && <Pressable onPress={onRetry} hitSlop={8} accessibilityRole="button"><Text style={s.link}>{t('autosave.retry')}</Text></Pressable>}
      </View>
      <Button label={t('common.done')} onPress={onDone} />
    </View>
  );
}
