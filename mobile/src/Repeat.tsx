import type { ItemType } from '@fooddex/core';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { DatePicker } from './DatePicker';
import { Choice, s, Text } from './ui';

type Unit = ItemType['repeat_unit'];
export type RepeatFields = { repeat_every: number; repeat_unit: Unit; repeat_next: string | null };

/** The schedules on offer: weekly bread, a monthly toothbrush head, a water filter every 2 or 3 months. */
const PRESETS: [number, Unit][] = [[1, 'week'], [2, 'week'], [1, 'month'], [2, 'month'], [3, 'month']];
const key = (every: number, unit: Unit) => (every ? `${every}${unit}` : 'off');

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function inOnePeriod(every: number, unit: Unit): string {
  const d = new Date();
  if (unit === 'day') d.setDate(d.getDate() + every);
  else if (unit === 'week') d.setDate(d.getDate() + 7 * every);
  else d.setMonth(d.getMonth() + every);
  return iso(d);
}

/**
 * Comes back on the list on a schedule (#51), however much is at home. The server puts it on the list in
 * the morning of the next date and moves the date on by one period.
 */
export function Repeat({ value, onChange }: { value: RepeatFields; onChange: (v: Partial<RepeatFields>) => void }) {
  const { t } = useTranslation();
  const on = value.repeat_every > 0;
  const current = key(value.repeat_every, value.repeat_unit);
  const options: [string, string][] = [['off', t('repeat.off')], ...PRESETS.map(([n, u]) => [key(n, u), t(`repeat.every.${u}`, { count: n })] as [string, string])];
  // A schedule that isn't a preset (set elsewhere) still shows as picked.
  if (on && !options.some(([k]) => k === current)) options.push([current, t(`repeat.every.${value.repeat_unit}`, { count: value.repeat_every })]);
  const pick = (k: string) => {
    if (k === 'off') return onChange({ repeat_every: 0 });
    const [every, unit] = PRESETS.find(([n, u]) => key(n, u) === k) ?? [value.repeat_every, value.repeat_unit];
    onChange({ repeat_every: every, repeat_unit: unit, repeat_next: on && value.repeat_next ? value.repeat_next : inOnePeriod(every, unit) });
  };
  return (
    <View style={{ gap: 10, paddingVertical: 12 }}>
      <View>
        <Text style={{ fontSize: 15, fontWeight: '500' }}>{t('repeat.title')}</Text>
        <Text style={s.muted}>{t('repeat.hint')}</Text>
      </View>
      <Choice value={current} onChange={pick} options={options} />
      {on && (
        <View style={{ gap: 4 }}>
          <DatePicker label={t('repeat.next')} value={value.repeat_next}
            onChange={(v) => onChange({ repeat_next: v ?? inOnePeriod(value.repeat_every, value.repeat_unit) })} />
          <Text style={s.muted}>{t('repeat.nextHint')}</Text>
        </View>
      )}
    </View>
  );
}
