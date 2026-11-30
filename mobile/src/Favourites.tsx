import { accents, categoryColour, dark, radii, suggestIcon, typeName, type Favourite } from '@fooddex/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { api } from './api';
import { Star } from './CheckPanel';
import { useNav } from './nav';
import { putOnList } from './toList';
import { Glyph, Icon, s, SectionTitle, Text } from './ui';

/** A favourite's name in the app's language (a product has one name). */
export const favouriteName = (f: Favourite, locale: string) => typeName(f, locale) || f.name_de;
export const favouriteIcon = (f: Favourite) => f.icon ?? suggestIcon(`${f.name_en} ${f.name_de}`);
export const favouriteColour = (f: Favourite) => accents[f.colour ?? categoryColour(f.category)];

/** The star in an item's or product's header. */
export function FavouriteStar({ on, onPress }: { on: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={t(on ? 'fav.unstar' : 'fav.star')} accessibilityState={{ selected: on }} hitSlop={4}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: radii.button, backgroundColor: dark.surface, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
      <Star on={on} size={22} />
    </Pressable>
  );
}

/** Puts a favourite on its list (or the first one), unless it, or its kind of item, is already there. */
async function putFavouriteOnList(f: Favourite, name: string) {
  if (f.kind === 'product') return putOnList(f.id);
  const type = await api.itemType(f.id);
  const listId = type.list_id ?? (await api.lists())[0]?.id;
  if (listId == null) throw new Error('no list');
  const ids = new Set(type.products.map((p) => p.id));
  const open = (await api.list(listId)).groups.flatMap((g) => g.entries)
    .find((e) => !e.done && (e.type_id === f.id || (e.product_id != null && ids.has(e.product_id))
      || [f.name_de, f.name_en].some((n) => n.toLowerCase() === e.name.toLowerCase())));
  return open ?? api.addEntry(listId, { name, category: f.category, type_id: f.id });
}

/** Home: each favourite with how many are at home, and one tap to put it on the list. */
export function HomeFavourites({ items }: { items: Favourite[] }) {
  const { t, i18n } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const add = useMutation({ mutationFn: ({ f, name }: { f: Favourite; name: string }) => putFavouriteOnList(f, name), onSuccess: () => qc.invalidateQueries() });
  return (
    <>
      <SectionTitle>{t('fav.title')}</SectionTitle>
      {items.length === 0 && <Text style={s.muted}>{t('fav.empty')}</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {items.map((f) => {
          const name = favouriteName(f, i18n.language);
          const c = favouriteColour(f);
          const open = () => nav.go(f.kind === 'type' ? { name: 'type', id: f.id } : { name: 'item', id: f.id });
          return (
            <View key={`${f.kind}${f.id}`} style={{ width: '31.6%', backgroundColor: dark.surface, borderRadius: radii.card, borderWidth: 1, borderColor: dark.line, borderTopWidth: 3, borderTopColor: c, overflow: 'hidden' }}>
              <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={name}
                style={({ pressed }) => ({ padding: 10, paddingBottom: 6, gap: 4, opacity: pressed ? 0.75 : 1 })}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
                  <Icon name={favouriteIcon(f)} size={20} color={c} />
                  <Text style={{ fontSize: 18, fontWeight: '700', color: f.in_stock > 0 ? dark.text : dark.faint }}>{fmt(f.in_stock)}</Text>
                </View>
                <Text style={{ fontSize: 14, fontWeight: '600' }} numberOfLines={1}>{name}</Text>
                <Text style={{ fontSize: 11, color: f.in_stock > 0 ? dark.muted : accents.rose }} numberOfLines={1}>
                  {f.in_stock > 0 ? t('fav.atHome', { count: f.in_stock }) : t('fav.noneAtHome')}
                </Text>
              </Pressable>
              {f.on_list ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 7, borderTopWidth: 1, borderColor: dark.line }}>
                  <Glyph name="check" size={13} color={accents.mint} />
                  <Text style={{ fontSize: 12, fontWeight: '600', color: accents.mint }} numberOfLines={1}>{t('fav.onList')}</Text>
                </View>
              ) : (
                <Pressable onPress={() => add.mutate({ f, name })} disabled={add.isPending} accessibilityRole="button" accessibilityLabel={t('fav.addToList', { name })}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 7, borderTopWidth: 1, borderColor: dark.line, opacity: pressed ? 0.6 : 1 })}>
                  <Glyph name="plus" size={13} color={dark.text} />
                  <Text style={{ fontSize: 12, fontWeight: '600' }} numberOfLines={1}>{t('fav.toList')}</Text>
                </Pressable>
              )}
            </View>
          );
        })}
      </View>
    </>
  );
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
