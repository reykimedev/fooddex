import { accents, catalogTagName, categoryColour, categoryIcon, dark, fold, householdTags, radii, rankSearch, typeLook, typeName, type Aisle, type Placement } from '@fooddex/core';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { api } from './api';
import { useCategories } from './Categories';
import { Field, Glyph, Icon, s, SheetScroll, Text } from './ui';

/** What a store section holds: categories and sub-categories (keys), tags, and single items by name. */
export type Contents = { categories: string[]; tags: string[]; items: string[] };
export type ContentKind = keyof Contents;

const key = (name: string) => name.toLowerCase().split(/\s+/).filter(Boolean).join(' ');
/** Whether a section holds this already; tags and items in any case. */
export const holds = (have: string[], value: string) => have.some((x) => key(x) === key(value));
export const without = (have: string[], value: string) => have.filter((x) => key(x) !== key(value));

/** The items placed in a section, by name. */
export const itemsIn = (aisle: Aisle | null, placements: readonly Placement[]) =>
  (aisle ? placements.filter((p) => key(p.aisle_name) === key(aisle.name)).map((p) => p.item) : []);

/**
 * Chooses what sits in a section: whole categories, sub-categories (a category opens to show them), tags
 * and single items, all found by one search. Each one sits in one section per store, so a choice that is in
 * another section says which, and is taken out of there.
 */
export function SectionContents({ value, others, placements, onToggle, busy }: {
  value: Contents; others: readonly Aisle[]; placements: readonly Placement[];
  onToggle: (kind: ContentKind, what: string, on: boolean) => void; busy?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const cats = useCategories();
  const [q, setQ] = useState('');
  const [opened, setOpened] = useState<string | null>(null);
  const types = useQuery({ queryKey: ['types', ''], queryFn: () => api.types('') });
  const names = useMemo(() => {
    const own = householdTags(types.data ?? []);
    // A starter tag goes by its name in the app's language; the section finds its items by either name.
    const starter = new Map((types.data ?? []).flatMap((x) => x.catalog_tags).map((x) => [x.key, catalogTagName(x, lang)]));
    const itemName = new Map((types.data ?? []).flatMap((x) => [[key(x.name_de), typeName(x, lang)], [key(x.name_en), typeName(x, lang)]] as [string, string][]));
    return { tags: [...own, ...[...starter.values()].filter((x) => !holds(own, x))], itemName };
  }, [types.data, lang]);
  const showItem = (item: string) => names.itemName.get(key(item)) ?? item;
  const holder = (kind: ContentKind, what: string) => (kind === 'items'
    ? placements.find((p) => key(p.item) === key(what) && others.some((a) => key(a.name) === key(p.aisle_name)))?.aisle_name
    : others.find((a) => holds(kind === 'tags' ? a.tags : a.categories, what))?.name);

  const line = (kind: ContentKind, what: string, name: string, more: { indent?: boolean; hint?: string; icon?: ReactNode; end?: ReactNode } = {}) => {
    const on = holds(value[kind], what);
    const other = on ? undefined : holder(kind, what);
    return (
      <View key={`${kind}:${what}`} style={[s.row, { gap: 0, paddingLeft: more.indent ? 30 : 0 }]}>
        <Pressable onPress={() => onToggle(kind, what, !on)} disabled={busy} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={name}
          style={({ pressed }) => [s.row, { flex: 1, minHeight: more.indent ? 40 : 46, gap: 10, paddingLeft: 12, opacity: pressed ? 0.6 : 1 }]}>
          <View style={{ width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: on ? accents.mint : dark.lineStrong, backgroundColor: on ? accents.mint : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
            {on && <Glyph name="check" size={14} color={dark.ink} />}
          </View>
          {more.icon}
          <Text style={[s.text, { flexShrink: 1 }]} numberOfLines={1}>{name}</Text>
          <Text style={[s.muted, { flex: 1, textAlign: 'right', paddingRight: 12 }]} numberOfLines={1}>{other ? t('stores.inSection', { section: other }) : more.hint ?? ''}</Text>
        </Pressable>
        {more.end}
      </View>
    );
  };
  const catIcon = (c: string) => <Icon name={categoryIcon(c)} size={18} color={accents[categoryColour(c)]} />;

  const needle = fold(q.trim());
  const has = (...texts: string[]) => texts.some((x) => fold(x).includes(needle));
  const found = !needle ? [] : [
    ...cats.rows.filter((c) => has(c.name_de, c.name_en)).map((c) => line('categories', c.key, cats.name(c.key), { icon: catIcon(c.key), hint: t('stores.kindCategory') })),
    ...cats.rows.flatMap((c) => c.subs.filter((x) => has(x.name_de, x.name_en)).map((x) => line('categories', x.key, cats.name(x.key), { icon: catIcon(c.key), hint: cats.name(c.key) }))),
    ...names.tags.filter((x) => has(x)).map((x) => line('tags', x, x, { icon: <Text style={{ width: 18, textAlign: 'center', fontWeight: '700', color: accents.lilac }}>#</Text>, hint: t('stores.kindTag') })),
    ...rankSearch(types.data ?? [], q, (x) => typeLook(x, typeName(x, lang)), 12).map((x) => (
      line('items', x.name_de, typeName(x, lang), { icon: <Icon name={x.icon} size={18} color={accents[x.colour ?? categoryColour(x.category)]} />, hint: t('stores.kindItem') }))),
  ];
  const browse = cats.rows.flatMap((c) => {
    const open = opened === c.key;
    const inside = c.subs.filter((x) => holds(value.categories, x.key)).length;
    return [
      line('categories', c.key, cats.name(c.key), {
        icon: catIcon(c.key),
        hint: inside && !open ? t('stores.subsHere', { count: inside }) : undefined,
        end: c.subs.length > 0 && (
          <Pressable onPress={() => setOpened(open ? null : c.key)} hitSlop={4} accessibilityRole="button" accessibilityState={{ expanded: open }}
            accessibilityLabel={t('stores.showSubs', { category: cats.name(c.key) })}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Glyph name={open ? 'up' : 'down'} size={18} color={dark.muted} />
          </Pressable>
        ),
      }),
      ...(open ? c.subs.map((x) => line('categories', x.key, cats.name(x.key), { indent: true })) : []),
    ];
  });
  const chosen: [ContentKind, string, string, string][] = [
    ...value.categories.map((c) => ['categories', c, c.includes('/') ? `${cats.name(c.split('/')[0])} · ${cats.name(c)}` : cats.name(c), accents[categoryColour(c)]] as [ContentKind, string, string, string]),
    ...value.tags.map((x) => ['tags', x, x, accents.lilac] as [ContentKind, string, string, string]),
    ...value.items.map((x) => ['items', x, showItem(x), dark.text] as [ContentKind, string, string, string]),
  ];
  return (
    <View style={{ gap: 10 }}>
      {chosen.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {chosen.map(([kind, what, name, colour]) => (
            <Pressable key={`${kind}:${what}`} onPress={() => onToggle(kind, what, false)} disabled={busy} accessibilityRole="button" accessibilityLabel={t('stores.takeOut', { name })}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 34, paddingHorizontal: 10, borderRadius: radii.chip, borderWidth: 1.5, borderColor: colour, backgroundColor: dark.ground }}>
              <Text style={{ fontWeight: '600', fontSize: 13 }}>{name}</Text>
              <Glyph name="close" size={13} color={dark.muted} />
            </Pressable>
          ))}
        </View>
      )}
      <Field value={q} onChange={setQ} placeholder={t('stores.findContents')} />
      <SheetScroll style={{ maxHeight: 300, borderRadius: radii.button, borderWidth: 1, borderColor: dark.line, backgroundColor: dark.ground }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {needle ? found : browse}
        {!!needle && found.length === 0 && <Text style={[s.muted, { padding: 14 }]}>{t('stores.noneFound')}</Text>}
      </SheetScroll>
    </View>
  );
}
