import { accents, dark, ingredientList, type Product } from '@fooddex/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { Text } from './ui';

/**
 * A product's ingredients as a list, allergens highlighted, in the app's language when Open Food
 * Facts has it (#101). The original text is a tap away, as Open Food Facts wrote it.
 */
export function Ingredients({ product: p }: { product: Product }) {
  const { t, i18n } = useTranslation();
  const [asText, setAsText] = useState(false);
  const x = p.details;
  const text = (i18n.language.startsWith('de') ? x.ingredients : x.ingredients_en) ?? x.ingredients ?? x.ingredients_en;
  if (!text) return null;
  const list = ingredientList(text, p.allergens);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: 12, color: dark.muted }}>{t('details.ingredients')}</Text>
        {list.length > 1 && (
          <Pressable onPress={() => setAsText((v) => !v)} hitSlop={8} accessibilityRole="button">
            <Text style={{ fontSize: 12, color: accents.mint, fontWeight: '600' }}>{t(asText ? 'details.ingredientsList' : 'details.ingredientsText')}</Text>
          </Pressable>
        )}
      </View>
      {asText || list.length <= 1 ? <Text selectable style={{ fontSize: 14, lineHeight: 20 }}>{text}</Text> : (
        <View style={{ gap: 3 }}>
          {list.map((parts, n) => (
            <View key={n} style={{ flexDirection: 'row', gap: 8 }}>
              <Text style={{ fontSize: 14, lineHeight: 20, color: dark.faint }}>•</Text>
              <Text style={{ flex: 1, fontSize: 14, lineHeight: 20 }}>
                {parts.map((pt, k) => pt.allergen
                  ? <Text key={k} style={{ fontWeight: '700', color: accents.butter }}>{pt.text}</Text>
                  : pt.text)}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
