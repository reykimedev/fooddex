import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { s, Stepper, Text } from './ui';

/** The steps the rule moves through: days to a year. 0 is no rule of its own. */
const STEPS = [0, 1, 2, 3, 4, 5, 7, 10, 14, 21, 30, 60, 90, 180, 365];

/** "4 days", "3 weeks", "6 months": how a rule reads. */
export function keepsLabel(days: number, t: TFunction): string {
  if (days >= 30 && days % 30 === 0) return t('opened.months', { count: days / 30 });
  if (days >= 14 && days % 7 === 0) return t('opened.weeks', { count: days / 7 });
  return t('opened.days', { count: days });
}

/**
 * How long an opened package keeps (#48), on an item or a product. `fallback` is what applies without an own rule
 * (the item's rule, or what the Open Food Facts storage text says), shown as the hint.
 */
export function OpenedDays({ value, fallback, fallbackFrom, onChange }: {
  value: number | null; fallback?: number | null; fallbackFrom?: 'item' | 'storage'; onChange: (days: number | null) => void;
}) {
  const { t } = useTranslation();
  const v = value ?? 0;
  const at = STEPS.findIndex((x) => x >= v);
  const i = at < 0 ? STEPS.length - 1 : at;
  const set = (n: number) => onChange(STEPS[n] || null);
  const hint = value ? t('opened.own')
    : fallback ? t(fallbackFrom === 'item' ? 'opened.fromItem' : 'opened.fromStorage', { keeps: keepsLabel(fallback, t) })
    : t('opened.none');
  return (
    <View style={[s.row, { minHeight: 56, justifyContent: 'space-between' }]}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, fontWeight: '500' }}>
          {value ? t('opened.keeps', { keeps: keepsLabel(value, t) }) : t('opened.title')}
        </Text>
        <Text style={s.muted}>{hint}</Text>
      </View>
      <Stepper value={v} hideValue onMinus={i > 0 ? () => set(STEPS[i] === v ? i - 1 : Math.max(0, i - 1)) : undefined}
        onPlus={() => set(STEPS[i] === v ? Math.min(STEPS.length - 1, i + 1) : i)} />
    </View>
  );
}
