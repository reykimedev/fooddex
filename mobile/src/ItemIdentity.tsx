import { accents, barcodeModules, barRuns, categoryColour, dark, itemIcon, type Product } from '@fooddex/core';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { useCategories } from './Categories';
import { Button, Card, Glyph, Icon, s, Text } from './ui';

/**
 * The top of an item's details (#99): the icon and category it uses (tap to change them), and its
 * barcode drawn as bars with the number under it, to copy or to scan from another phone.
 */
export function ItemIdentity({ product: p, onEditLook }: { product: Product; onEditLook: () => void }) {
  const { t } = useTranslation();
  const cats = useCategories();
  const colour = accents[p.colour ?? categoryColour(p.category)];
  return (
    <Card style={{ paddingVertical: 4, gap: 0 }}>
      <Pressable onPress={onEditLook} accessibilityRole="button" accessibilityLabel={t('item.editLook')}
        style={({ pressed }) => [s.row, { minHeight: 60, gap: 12, opacity: pressed ? 0.7 : 1 }]}>
        <View style={{ width: 40, height: 40, borderRadius: 10, borderWidth: 1.5, borderColor: colour, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={itemIcon(p.icon, p.name, p.category)} size={26} color={colour} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 15, fontWeight: '500' }}>{t('item.look')}</Text>
          <Text style={s.muted}>{cats.name(p.category)}{p.icon ? '' : ` · ${t('item.lookAuto')}`}</Text>
        </View>
        <Glyph name="edit" size={16} color={dark.muted} />
      </Pressable>
      {p.barcode && <>
        <View style={s.divider} />
        <BarcodeRow code={p.barcode} />
      </>}
    </Card>
  );
}

function BarcodeRow({ code }: { code: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const modules = barcodeModules(code);
  const copy = () => Clipboard.setStringAsync(code).then(() => setCopied(true), () => undefined);
  return (
    <View style={{ paddingVertical: 12, gap: 10 }}>
      <Text style={{ fontSize: 15, fontWeight: '500' }}>{t('item.barcode')}</Text>
      {modules && (
        // Black on white with a quiet zone, so another phone can scan it off the screen.
        <View style={{ alignSelf: 'center', backgroundColor: '#FFFFFF', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8 }}
          accessibilityRole="image" accessibilityLabel={t('item.barcodeOf', { code })}>
          <Svg width={modules.length * 2} height={64} viewBox={`0 0 ${modules.length} 32`} preserveAspectRatio="none">
            {barRuns(modules).map(([x, w]) => <Rect key={x} x={x} y={0} width={w} height={32} fill="#000000" />)}
          </Svg>
        </View>
      )}
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text selectable style={{ fontSize: 17, letterSpacing: 1.5, fontVariant: ['tabular-nums'] }}>{code}</Text>
        <Button small kind="quiet" icon={copied ? 'check' : undefined} label={t(copied ? 'item.copied' : 'item.copy')} onPress={copy} />
      </View>
    </View>
  );
}
