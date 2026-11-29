import { dark, radii } from '@fooddex/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { Glyph, s, Text } from './ui';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromIso = (v: string) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const quick = [3, 7, 14, 30, 90, 365] as const;

/**
 * Best before: a field that opens a month calendar with quick picks (in 3 days, in a week, ...).
 * The same on the phone and in the browser, no typing. `value` is YYYY-MM-DD or null (no date).
 */
export function DatePicker({ label, value, onChange }: { label?: string; value: string | null; onChange: (v: string | null) => void }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const today = new Date();
  const [month, setMonth] = useState(() => { const d = value ? fromIso(value) : today; return new Date(d.getFullYear(), d.getMonth(), 1); });
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(i18n.language, o);
  const shown = value ? fmt({ weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }).format(fromIso(value)) : t('date.none');
  const pick = (v: string | null) => { onChange(v); setOpen(false); };

  // Monday first; blanks before the 1st.
  const first = (month.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  const weekdays = Array.from({ length: 7 }, (_, i) => fmt({ weekday: 'narrow' }).format(new Date(2024, 0, 1 + i))); // 1 Jan 2024 was a Monday
  const todayIso = iso(today);

  return (
    <View style={{ gap: 6 }}>
      {!!label && <Text style={{ fontSize: 12, color: dark.muted }}>{label}</Text>}
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityLabel={label ?? t('date.pick')} accessibilityState={{ expanded: open }}
        style={[s.row, { height: 48, paddingHorizontal: 14, borderRadius: radii.button, borderWidth: 1, borderColor: open ? dark.text : dark.lineStrong, backgroundColor: dark.ground }]}>
        <Text style={[s.text, { flex: 1 }, value ? null : { color: dark.muted }]}>{shown}</Text>
        <Glyph name={open ? 'up' : 'down'} size={16} color={dark.muted} />
      </Pressable>
      {open && (
        <View style={{ gap: 10, padding: 12, borderRadius: radii.card, backgroundColor: dark.ground }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {quick.map((n) => (
              <Pressable key={n} onPress={() => pick(iso(addDays(today, n)))} accessibilityRole="button"
                style={{ height: 32, paddingHorizontal: 10, borderRadius: radii.chip, justifyContent: 'center', borderWidth: 1, borderColor: dark.lineStrong }}>
                <Text style={{ fontSize: 13, fontWeight: '600' }}>{t(`date.in${n}`)}</Text>
              </Pressable>
            ))}
          </View>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Pressable onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('date.prev')}
              style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
              <Glyph name="back" size={18} />
            </Pressable>
            <Text style={{ fontWeight: '700' }}>{fmt({ month: 'long', year: 'numeric' }).format(month)}</Text>
            <Pressable onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('date.next')}
              style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
              <Glyph name="next" size={18} />
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {weekdays.map((w, i) => (
              <Text key={`w${i}`} style={{ width: `${100 / 7}%`, textAlign: 'center', fontSize: 12, color: dark.faint, paddingBottom: 4 }}>{w}</Text>
            ))}
            {cells.map((d, i) => {
              if (!d) return <View key={`b${i}`} style={{ width: `${100 / 7}%`, height: 40 }} />;
              const v = iso(d);
              const on = v === value;
              const past = v < todayIso;
              return (
                <Pressable key={v} onPress={() => pick(v)} accessibilityRole="button" accessibilityState={{ selected: on }}
                  accessibilityLabel={fmt({ day: 'numeric', month: 'long', year: 'numeric' }).format(d)}
                  style={{ width: `${100 / 7}%`, height: 40, alignItems: 'center', justifyContent: 'center' }}>
                  <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: on ? dark.text : 'transparent', borderWidth: v === todayIso && !on ? 1 : 0, borderColor: dark.lineStrong }}>
                    <Text style={{ fontSize: 14, fontWeight: on ? '700' : '500', color: on ? dark.ink : past ? dark.faint : dark.text }}>{d.getDate()}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
          {value && (
            <Pressable onPress={() => pick(null)} accessibilityRole="button" style={{ alignSelf: 'center', padding: 6 }}>
              <Text style={s.muted}>{t('date.clear')}</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}
