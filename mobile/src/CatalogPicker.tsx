import { accents, dark, pickerRows, radii, type PickerRow } from '@fooddex/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { api } from './api';
import { Button, Field, Glyph, Icon, s, Sheet, SheetScroll, Text } from './ui';

/** The results area of a search sheet: fixed, so it doesn't jump while typing, and smaller on a short screen. */
export const pickerListHeight = (windowHeight: number) => Math.max(200, Math.min(380, Math.round(windowHeight * 0.4)));

/** What the picker hands back: a catalog item, a product, or a name typed that matched nothing. */
export type Picked = { kind: 'type' | 'product' | 'text'; id: number | null; name: string };

/**
 * Search and select over the catalog (#95): items and products in one list, with their icon and
 * colour. `multiple` lets you tick several and confirm with Done; otherwise a tap picks one.
 * `allowText` adds "Use “…”" for a name that isn't in the catalog.
 */
export function CatalogPicker({ open, onClose, onPick, title, multiple, allowText }: {
  open: boolean; onClose: () => void; onPick: (picked: Picked[]) => void; title?: string; multiple?: boolean; allowText?: boolean;
}) {
  return (
    <Sheet open={open} onClose={onClose}>
      {open && <Body title={title} multiple={multiple} allowText={allowText} onPick={(p) => { onPick(p); onClose(); }} />}
    </Sheet>
  );
}

function Body({ title, multiple, allowText, onPick }: { title?: string; multiple?: boolean; allowText?: boolean; onPick: (picked: Picked[]) => void }) {
  const { t, i18n } = useTranslation();
  const { height } = useWindowDimensions();
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<Map<string, Picked>>(new Map());
  // Everything loaded once and searched here, on the device (#254); products only once something is typed.
  const types = useQuery({ queryKey: ['types', ''], queryFn: () => api.types('') });
  const products = useQuery({ queryKey: ['products', ''], queryFn: () => api.products('') });
  const rows = pickerRows(types.data ?? [], q.trim() ? products.data ?? [] : [], q, i18n.language);
  const text = q.trim();
  const exact = rows.some((r) => r.name.toLowerCase() === text.toLowerCase());
  const asPicked = (r: PickerRow): Picked => ({ kind: r.kind, id: r.id, name: r.name });
  const tap = (key: string, p: Picked) => {
    if (!multiple) return onPick([p]);
    setChosen((m) => { const n = new Map(m); if (n.has(key)) n.delete(key); else n.set(key, p); return n; });
  };
  return (
    <>
      <Text style={s.h2}>{title ?? t('picker.title')}</Text>
      <Field value={q} onChange={setQ} placeholder={t('type.search')} autoFocus
        onSubmit={() => { if (!multiple && rows[0]) onPick([asPicked(rows[0])]); }} />
      {/* A fixed height, so the sheet keeps its size whatever the search finds (#279). */}
      <SheetScroll style={{ height: pickerListHeight(height) }} keyboardShouldPersistTaps="handled">
        {rows.map((r) => {
          const on = chosen.has(r.key);
          const c = accents[r.colour];
          return (
            <Pressable key={r.key} onPress={() => tap(r.key, asPicked(r))} accessibilityRole={multiple ? 'checkbox' : 'button'}
              accessibilityState={multiple ? { checked: on } : undefined} style={({ pressed }) => [s.row, { paddingVertical: 8, gap: 12, opacity: pressed ? 0.7 : 1 }]}>
              <View style={{ width: 36, height: 36, borderRadius: radii.button, borderWidth: 1.5, borderColor: c, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={r.icon} size={20} color={c} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.text} numberOfLines={1}>{r.name}</Text>
                <Text style={s.muted} numberOfLines={1}>{r.kind === 'product' ? r.sub : `${t('picker.item')} · ${r.sub}`}</Text>
              </View>
              {multiple && (
                <View style={{ width: 24, height: 24, borderRadius: 5, backgroundColor: on ? accents.mint : 'transparent', borderWidth: on ? 0 : 1.5, borderColor: dark.lineStrong, alignItems: 'center', justifyContent: 'center' }}>
                  {on && <Glyph name="check" size={16} color={dark.ink} stroke={3} />}
                </View>
              )}
            </Pressable>
          );
        })}
        {allowText && !!text && !exact && (
          <Pressable onPress={() => tap(`x${text.toLowerCase()}`, { kind: 'text', id: null, name: text })} accessibilityRole="button"
            style={[s.row, { paddingVertical: 10, gap: 12 }]}>
            <View style={{ width: 36, height: 36, borderRadius: radii.button, borderWidth: 1.5, borderStyle: 'dashed', borderColor: dark.lineStrong, alignItems: 'center', justifyContent: 'center' }}>
              <Glyph name={chosen.has(`x${text.toLowerCase()}`) ? 'check' : 'plus'} size={18} color={accents.mint} />
            </View>
            <Text style={s.text}>{t('picker.useText', { name: text })}</Text>
          </Pressable>
        )}
        {!rows.length && !text && types.isFetched && <Text style={s.muted}>{t('picker.empty')}</Text>}
      </SheetScroll>
      {multiple && (
        <Button label={chosen.size ? t('picker.pickN', { count: chosen.size }) : t('common.done')} disabled={!chosen.size}
          onPress={() => onPick([...chosen.values()])} />
      )}
    </>
  );
}
