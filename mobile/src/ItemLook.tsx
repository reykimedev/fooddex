import { accents, categoryColour, dark, itemIcon, radii, type Colour } from '@fooddex/core';
import { View } from 'react-native';
import { Icon } from './ui';

/** What an item's look is drawn from: a product, a stock row or a list entry. */
export type Look = { name: string; category: string; icon?: string | null; colour?: Colour | null };

/** The colour an item shows: its own, else its category's. */
export function lookColour(x: Look): string {
  return accents[x.colour ?? categoryColour(x.category)];
}

/**
 * An item's icon in its colour, the same in every result list (search, the list's add panel, the
 * scanner's check search), so a product looks alike wherever it turns up (#102). `dim` greys it out,
 * for things not at home.
 */
export function ItemLook({ item, size = 40, dim }: { item: Look; size?: number; dim?: boolean }) {
  const c = dim ? dark.faint : lookColour(item);
  return (
    <View style={{ width: size, height: size, borderRadius: radii.button, borderWidth: 1.5, borderColor: c, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={itemIcon(item.icon, item.name, item.category)} size={size * 0.55} color={c} />
    </View>
  );
}
