import { accents, categoryColour, categoryIcon, dark, radii, typeName, type ItemType, type Product } from '@fooddex/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { api } from './api';
import { useCategories } from './Categories';
import { DatePicker } from './DatePicker';
import { Button, Field, Icon, s, Stepper, Text } from './ui';

/**
 * Fresh produce and other things without a package or code (green beans, apples, a bunch of herbs):
 * pick the item, say how many and until when, and it goes into this place. No fill level: loose things
 * are counted. Under the hood it is a plain product of that item type, without a barcode, so it counts,
 * expires and goes on the list like the rest.
 */
export function LooseForm({ placeId, onDone }: { placeId: number; onDone: (added: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const cats = useCategories();
  const [q, setQ] = useState('');
  // The item type picked, or just a name typed that isn't in the catalog (type null).
  const [picked, setPicked] = useState<{ type: ItemType | null; name: string } | null>(null);
  const [count, setCount] = useState(1);
  const [expires, setExpires] = useState<string | null>(null);
  const needle = q.trim();
  const types = useQuery({ queryKey: ['types', needle], queryFn: () => api.types(needle), enabled: !picked && needle.length > 0 });

  const add = useMutation({
    mutationFn: async () => {
      const product = picked!.type ? await looseProduct(picked!.type, i18n.language) : await api.createProduct({ name: picked!.name });
      await api.addStock({ product_id: product.id, place_id: placeId, quantity: count, expires_on: expires });
    },
    onSuccess: () => onDone(true),
  });

  if (!picked) {
    const matches = (types.data ?? []).slice(0, 8);
    return (
      <>
        <Text style={s.h2}>{t('place.addLoose')}</Text>
        <Text style={s.muted}>{t('place.addLooseHint')}</Text>
        <Field value={q} onChange={setQ} placeholder={t('place.addLooseSearch')} autoFocus />
        {matches.map((x) => (
          <Pressable key={x.id} onPress={() => setPicked({ type: x, name: typeName(x, i18n.language) })} accessibilityRole="button"
            style={({ pressed }) => [s.row, { gap: 12, minHeight: 48, paddingHorizontal: 12, borderRadius: radii.button, backgroundColor: pressed ? dark.ground : 'transparent' }]}>
            <Icon name={x.icon ?? categoryIcon(x.category)} size={26} color={accents[x.colour ?? categoryColour(x.category)]} />
            <Text style={[s.text, { flex: 1 }]} numberOfLines={1}>{typeName(x, i18n.language)}</Text>
            <Text style={s.muted}>{cats.name(x.category)}</Text>
          </Pressable>
        ))}
        {needle.length > 0 && types.isSuccess && (
          <Button kind="quiet" icon="plus" label={t('place.addLooseNew', { name: needle })} onPress={() => setPicked({ type: null, name: needle })} />
        )}
        <Button kind="quiet" label={t('common.cancel')} onPress={() => onDone(false)} />
      </>
    );
  }

  return (
    <>
      <Text style={s.h2}>{picked.name}</Text>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={s.text}>{t('place.addLooseCount')}</Text>
        <Stepper value={count} onMinus={() => setCount(Math.max(1, count - 1))} onPlus={() => setCount(count + 1)} />
      </View>
      <DatePicker label={t('scan.bestBefore')} value={expires} onChange={setExpires} />
      <Button icon="plus" label={t('place.addLooseAdd', { count })} disabled={add.isPending} onPress={() => add.mutate()} />
      <Button kind="quiet" label={t('common.back')} onPress={() => setPicked(null)} />
      {add.isError && <Text style={{ color: accents.rose }}>{t('common.error')}</Text>}
    </>
  );
}

/** The item type's own product without a code, made the first time ("Grüne Bohnen", no brand, no barcode). */
async function looseProduct(type: ItemType, locale: string): Promise<Product> {
  const names = [type.name_de, type.name_en].map((n) => n.toLowerCase());
  const own = (await api.typeProducts(type.id)).find((p) => !p.barcode && !p.brand && names.includes(p.name.toLowerCase()));
  return own ?? api.createProduct({ name: typeName(type, locale), type_id: type.id });
}
