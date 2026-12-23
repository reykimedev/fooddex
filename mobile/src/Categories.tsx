import { accents, categoryColour, categoryIcon, categoryName, dark, fold, radii, type Category } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { api } from './api';
import { Field, Glyph, Icon, s, SheetScroll, Text } from './ui';

/** The household's categories with their sub-categories, and the name each key shows in the app's language. */
export function useCategories() {
  const { i18n } = useTranslation();
  const lang = i18n.language;
  const { data } = useQuery({ queryKey: ['categoryRows'], queryFn: () => api.categoryRows() });
  return useMemo(() => {
    const rows: Category[] = data ?? [];
    return {
      rows,
      /** "Sauces" is "Saucen"; a sub-category by its own name, without its category's. */
      name: (key: string) => categoryName(rows, key, lang),
      order: new Map(rows.map((c, i) => [c.key, i])),
    };
  }, [data, lang]);
}

const row = { minHeight: 44, paddingHorizontal: 14, gap: 10 } as const;

/**
 * A compact category field: shows the chosen one, opens a short searchable list under it.
 *
 * With `onSub` an item's sub-category is picked too: a category opens to show its own, and a name typed in
 * the search can become a new one. With `all`, the first choice is every category (value null).
 */
export function CategorySelect({ label, value, onChange, sub, onSub, all }: {
  label: string; value: string | null; onChange: (c: string | null) => void;
  sub?: string | null; onSub?: (c: string | null) => void; all?: string;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const cats = useCategories();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const close = () => { setOpen(false); setQ(''); };
  const pick = (c: string | null, child: string | null = null) => {
    if (c !== value) onChange(c);
    onSub?.(child);
    // Tapping a category with sub-categories shows them; tapping it again, or one of them, is the choice.
    const more = !!onSub && !child && c !== value && !!cats.rows.find((x) => x.key === c)?.subs.length;
    if (!more) close();
  };
  const create = useMutation({
    mutationFn: () => api.createCategory({ name_de: q.trim(), name_en: q.trim(), parent: value! }),
    onSuccess: (c) => { qc.invalidateQueries({ queryKey: ['categoryRows'] }); onSub?.(c.key); close(); },
  });
  const needle = fold(q.trim());
  const has = (c: { key: string; name_de: string; name_en: string }) => [c.name_de, c.name_en].some((n) => fold(n).includes(needle));
  // A category in use without a row (hidden, or not here yet) still shows while it is the chosen one.
  const known: { key: string; name_de: string; name_en: string; subs: Category['subs'] }[] = !value || cats.order.has(value)
    ? cats.rows : [...cats.rows, { key: value, name_de: value, name_en: value, subs: [] }];
  const shown = known.flatMap((c) => {
    const subs = !onSub ? [] : needle ? c.subs.filter(has) : c.key === value ? c.subs : [];
    return !needle || has(c) || subs.length ? [{ c, subs }] : [];
  });
  const text = value == null ? all ?? '' : sub ? `${cats.name(value)} · ${cats.name(sub)}` : cats.name(value);
  const dot = (c: string) => <Icon name={categoryIcon(c)} size={22} color={accents[categoryColour(c)]} />;
  const canAdd = !!onSub && !!value && !!needle && !known.find((c) => c.key === value)?.subs.some((x) => [x.name_de, x.name_en].some((n) => fold(n) === needle));
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontSize: 12, color: dark.muted }}>{label}</Text>
      <Pressable onPress={() => (open ? close() : setOpen(true))} accessibilityRole="combobox" accessibilityState={{ expanded: open }} accessibilityLabel={`${label}: ${text}`}
        style={[s.row, { height: 48, paddingHorizontal: 14, gap: 10, borderRadius: radii.button, borderWidth: 1.5, borderColor: open ? dark.text : dark.lineStrong, backgroundColor: dark.ground }]}>
        {value != null && dot(value)}
        <Text style={[s.text, { flex: 1 }]} numberOfLines={1}>{text}</Text>
        <Glyph name={open ? 'up' : 'down'} size={18} color={dark.muted} />
      </Pressable>
      {open && (
        <View style={{ borderRadius: radii.button, borderWidth: 1, borderColor: dark.lineStrong, backgroundColor: dark.surface, overflow: 'hidden' }}>
          <View style={{ padding: 8 }}><Field value={q} onChange={setQ} placeholder={t('item.searchCategory')} /></View>
          <SheetScroll style={{ maxHeight: 300 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {all != null && !needle && (
              <Pressable onPress={() => pick(null)} accessibilityRole="radio" accessibilityState={{ selected: value === null }} style={[s.row, row]}>
                <Text style={[s.text, { flex: 1 }]}>{all}</Text>
                {value === null && <Glyph name="check" size={16} color={accents.mint} />}
              </Pressable>
            )}
            {shown.map(({ c, subs }) => {
              const on = c.key === value && !sub;
              return (
                <View key={c.key}>
                  <Pressable onPress={() => pick(c.key)} accessibilityRole="radio" accessibilityState={{ selected: on }}
                    style={({ pressed }) => [s.row, row, { backgroundColor: on || pressed ? dark.ground : 'transparent' }]}>
                    {dot(c.key)}
                    <Text style={[s.text, { flex: 1 }]}>{cats.name(c.key)}</Text>
                    {on ? <Glyph name="check" size={16} color={accents.mint} />
                      : !!onSub && c.subs.length > 0 && !subs.length && <Glyph name="down" size={16} color={dark.faint} />}
                  </Pressable>
                  {subs.map((x) => (
                    <Pressable key={x.key} onPress={() => pick(c.key, x.key)} accessibilityRole="radio" accessibilityState={{ selected: x.key === sub }}
                      style={({ pressed }) => [s.row, row, { minHeight: 40, paddingLeft: 42, backgroundColor: x.key === sub || pressed ? dark.ground : 'transparent' }]}>
                      <Text style={[s.text, { flex: 1 }]}>{cats.name(x.key)}</Text>
                      {x.key === sub && <Glyph name="check" size={16} color={accents.mint} />}
                    </Pressable>
                  ))}
                </View>
              );
            })}
            {canAdd && (
              <Pressable onPress={() => create.mutate()} disabled={create.isPending} accessibilityRole="button" style={[s.row, row]}>
                <Glyph name="plus" size={16} color={accents.mint} />
                <Text style={[s.text, { flex: 1 }]}>{t('category.addSub', { name: q.trim(), category: cats.name(value!) })}</Text>
              </Pressable>
            )}
          </SheetScroll>
        </View>
      )}
    </View>
  );
}
