import { accents, allergenKey, allergenTags, dark, labelKeys, radii, tidyTags, type ProductFilter } from '@fooddex/core';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { Button, Field, Glyph, s, Text } from './ui';

/** A chip that is on or off, like the label chips on a product. `tone` colours it when on. */
export function ToggleChip({ label, on, onPress, tone = dark.text, glyph, a11y }: {
  label: string; on: boolean; onPress: () => void; tone?: string; glyph?: 'close'; a11y?: string;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={a11y ?? label}
      style={({ pressed }) => ({ height: 34, paddingHorizontal: 12, borderRadius: radii.chip, flexDirection: 'row', alignItems: 'center', gap: 6,
        backgroundColor: on ? tone : dark.ground, borderWidth: 1, borderColor: on ? tone : dark.lineStrong, opacity: pressed ? 0.8 : 1 })}>
      <Text style={{ color: on ? dark.ink : dark.text, fontWeight: '600', fontSize: 13 }}>{label}</Text>
      {glyph && <Glyph name={glyph} size={14} color={on ? dark.ink : dark.muted} />}
    </Pressable>
  );
}

const Row = ({ title, children }: { title: string; children: ReactNode }) => (
  <View style={{ gap: 6 }}>
    <Text style={{ fontSize: 12, fontWeight: '700', letterSpacing: 1, color: dark.muted }}>{title.toUpperCase()}</Text>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
  </View>
);

const flip = (list: string[], x: string) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

/** The household's tags as one row of chips; tapping one filters by it, tapping it again clears it. */
export function TagRow({ tags, value, onChange }: { tags: string[]; value: string | null; onChange: (tag: string | null) => void }) {
  const { t } = useTranslation();
  if (!tags.length) return null;
  return (
    <Row title={t('filter.tags')}>
      {tags.map((tag) => <ToggleChip key={tag} label={tag} on={value === tag} tone={accents.lilac} onPress={() => onChange(value === tag ? null : tag)} />)}
    </Row>
  );
}

/** The Products tab's filters: labels to have, allergens to leave out, and the household's tags. */
export function ProductFilters({ value, onChange, tags }: { value: ProductFilter; onChange: (f: ProductFilter) => void; tags: string[] }) {
  const { t } = useTranslation();
  const labels = value.labels ?? [];
  const without = value.without ?? [];
  const active = labels.length > 0 || without.length > 0 || !!value.tag;
  return (
    <View style={{ gap: 10 }}>
      <Row title={t('filter.labels')}>
        {labelKeys.map((k) => <ToggleChip key={k} label={t(`label.${k}`)} on={labels.includes(k)} tone={accents.mint} onPress={() => onChange({ ...value, labels: flip(labels, k) })} />)}
      </Row>
      <Row title={t('filter.without')}>
        {allergenTags.map((a) => (
          <ToggleChip key={a} label={t(allergenKey(a))} a11y={t('filter.withoutOne', { name: t(allergenKey(a)) })} on={without.includes(a)} tone={accents.rose}
            onPress={() => onChange({ ...value, without: flip(without, a) })} />
        ))}
      </Row>
      <TagRow tags={tags} value={value.tag ?? null} onChange={(tag) => onChange({ ...value, tag })} />
      {without.length > 0 && <Text style={s.muted}>{t('filter.withoutHint')}</Text>}
      {active && (
        <Pressable onPress={() => onChange({ q: value.q })} hitSlop={8} accessibilityRole="button">
          <Text style={s.link}>{t('filter.clear')}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** An item's own tags: remove one with its ×, add a new one, or pick one the household already uses. */
export function TagEditor({ value, onChange, known }: { value: string[]; onChange: (tags: string[]) => void; known: string[] }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const add = (tag: string) => { onChange(tidyTags([...value, tag])); setText(''); };
  const has = (tag: string) => value.some((x) => x.toLowerCase() === tag.toLowerCase());
  const offered = known.filter((k) => !has(k));
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 13, fontWeight: '600', color: dark.muted }}>{t('tags.title')}</Text>
      {(value.length > 0 || offered.length > 0) && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {value.map((tag) => (
            <ToggleChip key={tag} label={tag} on tone={accents.lilac} glyph="close" a11y={t('tags.remove', { tag })} onPress={() => onChange(value.filter((x) => x !== tag))} />
          ))}
          {offered.map((tag) => <ToggleChip key={tag} label={`+ ${tag}`} on={false} onPress={() => add(tag)} />)}
        </View>
      )}
      <View style={[s.row, { gap: 8 }]}>
        <Field value={text} onChange={setText} placeholder={t('tags.add')} onSubmit={() => text.trim() && add(text)} />
        <Button small kind="outline" label={t('tags.addButton')} disabled={!text.trim()} onPress={() => add(text)} />
      </View>
      <Text style={s.muted}>{t('tags.hint')}</Text>
    </View>
  );
}
