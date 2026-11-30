import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { s, Stepper, Text } from './ui';

const STEP = 10;
const MAX = 90;

/**
 * Restock by fill level (#92), on an item or a product: when what is left, the open one counted by how full it
 * is, comes to this percent of one package, it goes on the list. 0 is off.
 */
export function MinFill({ value, onChange }: { value: number; onChange: (percent: number) => void }) {
  const { t } = useTranslation();
  return (
    <View style={[s.row, { minHeight: 56, justifyContent: 'space-between' }]}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, fontWeight: '500' }}>{value ? t('item.minFillAt', { percent: value }) : t('item.minFill')}</Text>
        <Text style={s.muted}>{t(value ? 'item.minFillOn' : 'item.minFillOff')}</Text>
      </View>
      <Stepper value={value} hideValue onMinus={value > 0 ? () => onChange(Math.max(0, value - STEP)) : undefined}
        onPlus={value < MAX ? () => onChange(Math.min(MAX, value + STEP)) : undefined} />
    </View>
  );
}
