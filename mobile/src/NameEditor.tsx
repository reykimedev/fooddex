import { accents, dark, hasTag, tidyTags } from '@fooddex/core';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ToggleChip } from './CatalogFilters';
import { Button, Field, s, Text } from './ui';

/**
 * An item's other names: the household's own can be added and removed, the catalog's are only shown.
 * `text` is the name being typed; the form keeps it, so Save takes it along without a tap on Add.
 */
export function NameEditor({ value, onChange, text, onText, known }: {
  value: string[]; onChange: (names: string[]) => void; text: string; onText: (text: string) => void; known: string[];
}) {
  const { t } = useTranslation();
  const add = () => { if (!hasTag(known, text.trim())) onChange(tidyTags([...value, text])); onText(''); };
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 13, fontWeight: '600', color: dark.muted }}>{t('names.title')}</Text>
      {value.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {value.map((name) => (
            <ToggleChip key={name} label={name} on tone={accents.mint} glyph="close" a11y={t('names.remove', { name })} onPress={() => onChange(value.filter((x) => x !== name))} />
          ))}
        </View>
      )}
      <View style={[s.row, { gap: 8 }]}>
        <Field value={text} onChange={(x) => onText(x.slice(0, 80))} placeholder={t('names.add')} onSubmit={() => text.trim() && add()} />
        <Button small kind="outline" label={t('names.addButton')} disabled={!text.trim()} onPress={add} />
      </View>
      {known.length > 0 && <Text style={s.muted}>{t('names.known', { names: known.join(', ') })}</Text>}
      <Text style={s.muted}>{t('names.hint')}</Text>
    </View>
  );
}
