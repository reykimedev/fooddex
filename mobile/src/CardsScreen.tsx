import {
  accents, barcodeModules, barRuns, code128Modules, dark, guessCardFormat, radii, type CardFields, type CardFormat, type LoyaltyCard,
} from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { api } from './api';
import { qrPath } from './labels';
import { useNav } from './nav';
import { BackHeader, Button, Card, Check, Choice, Empty, Field, Glyph, Note, s, Segmented, Sheet, SheetScroll, Text } from './ui';

// A till scanner reads black on white; these two are the barcode itself, not the app's colours.
const INK = '#000000';
const PAPER = '#FFFFFF';
const CARD_CODES = ['ean13', 'code128', 'qr', 'ean8', 'upc_a', 'code39'];

/** Loyalty cards (#55): own and shared store cards, shown as a barcode at the till. `open` shows one right away. */
export function CardsScreen({ open }: { open?: number }) {
  const { t } = useTranslation();
  const cards = useQuery({ queryKey: ['cards'], queryFn: api.cards });
  const [showing, setShowing] = useState<number | null>(open ?? null);
  const [editing, setEditing] = useState<LoyaltyCard | 'new' | null>(null);
  const shown = cards.data?.find((c) => c.id === showing) ?? null;
  return (
    <View style={s.screen}>
      <BackHeader kicker="Homie" title={t('cards.title')} />
      <ScrollView contentContainerStyle={s.content}>
        {cards.data?.length === 0 && <Empty>{t('cards.empty')}</Empty>}
        {!!cards.data?.length && (
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            {cards.data.map((c, n) => (
              <Pressable key={c.id} onPress={() => setShowing(c.id)} accessibilityRole="button" accessibilityHint={t('cards.show')}
                style={({ pressed }) => [s.row, { minHeight: 60, borderTopWidth: n ? 1 : 0, borderColor: dark.line, opacity: pressed ? 0.7 : 1 }]}>
                <View style={{ width: 40, height: 40, borderRadius: radii.button, backgroundColor: accents.lilac, alignItems: 'center', justifyContent: 'center' }}>
                  <Glyph name="qr" size={18} color={dark.ink} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.text}>{c.name}</Text>
                  <Text style={s.muted}>{[c.chain_name, c.shared ? t('cards.shared') : null].filter(Boolean).join(' · ')}</Text>
                </View>
                <Glyph name="next" size={18} color={dark.muted} />
              </Pressable>
            ))}
          </Card>
        )}
        <Button icon="plus" label={t('cards.add')} onPress={() => setEditing('new')} />
        <Text style={s.muted}>{t('cards.privacy')}</Text>
      </ScrollView>
      <Sheet open={shown !== null} onClose={() => setShowing(null)}>
        {shown && <CardFace card={shown} onEdit={shown.mine ? () => { setShowing(null); setEditing(shown); } : undefined} />}
      </Sheet>
      <Sheet open={editing !== null} onClose={() => setEditing(null)}>
        {editing !== null && <CardForm key={editing === 'new' ? 'new' : editing.id} card={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
      </Sheet>
    </View>
  );
}

/** In a store with a card for its chain, one tap shows it (on the list, #55). */
export function CardShortcut({ chainId }: { chainId: number | null }) {
  const nav = useNav();
  const cards = useQuery({ queryKey: ['cards'], queryFn: api.cards, enabled: chainId !== null, retry: false });
  const card = chainId === null ? undefined : cards.data?.find((c) => c.chain_id === chainId);
  if (!card) return null;
  return <Button small kind="outline" icon="qr" label={card.name} onPress={() => nav.go({ name: 'cards', open: card.id })} />;
}

/** The card as the till needs it: big, black on white, with the number under it. */
export function CardFace({ card, onEdit }: { card: LoyaltyCard; onEdit?: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={{ gap: 14 }}>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <View style={{ flex: 1 }}>
          <Text style={[s.h2, { fontSize: 22 }]}>{card.name}</Text>
          {!!card.chain_name && <Text style={s.muted}>{card.chain_name}</Text>}
        </View>
        {onEdit && <Button small kind="quiet" icon="edit" label={t('cards.edit')} onPress={onEdit} />}
      </View>
      <View style={{ backgroundColor: PAPER, borderRadius: radii.card, paddingVertical: 22, paddingHorizontal: 18, alignItems: 'center', gap: 12 }}
        accessibilityRole="image" accessibilityLabel={card.number}>
        <CardCode number={card.number} format={card.format} />
        <Text selectable style={{ color: INK, fontSize: 18, letterSpacing: 2, fontVariant: ['tabular-nums'] }}>{card.number}</Text>
      </View>
      <Text style={s.muted}>{card.mine ? t('cards.brighter') : `${t('cards.byOther')}. ${t('cards.brighter')}`}</Text>
    </View>
  );
}

function CardCode({ number, format }: { number: string; format: CardFormat }) {
  const { t } = useTranslation();
  if (format === 'qr') {
    const qr = qrPath(number);
    return (
      <Svg width={220} height={220} viewBox={`0 0 ${qr.size} ${qr.size}`}>
        <Path d={qr.d} fill={INK} />
      </Svg>
    );
  }
  const modules = format === 'ean13' ? barcodeModules(number) : code128Modules(number);
  if (!modules) return <Text style={{ color: INK }}>{t('cards.cantDraw')}</Text>;
  // Ten modules of white on each side: the quiet zone a scanner needs.
  const width = modules.length + 20;
  return (
    <Svg width="100%" height={120} viewBox={`0 0 ${width} 40`} preserveAspectRatio="none">
      {barRuns(modules).map(([x, w]) => <Rect key={x} x={x + 10} y={0} width={w} height={40} fill={INK} />)}
    </Svg>
  );
}

function CardForm({ card, onDone }: { card: LoyaltyCard | null; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const [f, setF] = useState<CardFields>(() => card
    ? { name: card.name, number: card.number, format: card.format, chain_id: card.chain_id, shared: card.shared }
    : { name: '', number: '', format: 'code128', chain_id: null, shared: false });
  const [scanning, setScanning] = useState(false);
  const set = (patch: Partial<CardFields>) => setF((x) => ({ ...x, ...patch }));
  const done = () => { void qc.invalidateQueries({ queryKey: ['cards'] }); onDone(); };
  const save = useMutation({ mutationFn: () => (card ? api.updateCard(card.id, f) : api.createCard(f)), onSuccess: done });
  const remove = useMutation({ mutationFn: () => api.deleteCard(card!.id), onSuccess: done });
  const number = f.number.trim();
  const badEan = f.format === 'ean13' && !/^\d{13}$/.test(number);
  const chainOptions: [number | null, string][] = [[null, t('cards.noChain')], ...(chains.data?.chains ?? []).map((c) => [c.id, c.name] as [number, string])];
  return (
    <SheetScroll style={{ maxHeight: 620 }} contentContainerStyle={{ gap: 14 }} keyboardShouldPersistTaps="handled">
      <Text style={[s.h2, { fontSize: 20 }]}>{card ? t('cards.edit') : t('cards.add')}</Text>
      {scanning ? (
        <CardScanner onCode={(code, as) => { setScanning(false); set({ number: code, format: guessCardFormat(code, as) }); }} onCancel={() => setScanning(false)} />
      ) : Platform.OS !== 'web' && (
        <Button kind="outline" icon="scan" label={t('cards.scan')} onPress={() => setScanning(true)} />
      )}
      <Field label={t('cards.number')} value={f.number} onChange={(v) => set({ number: v, format: f.format === 'qr' ? 'qr' : guessCardFormat(v) })} />
      <Segmented value={f.format} onChange={(v) => set({ format: v })}
        options={[['ean13', t('cards.formatEan13')], ['code128', t('cards.formatCode128')], ['qr', t('cards.formatQr')]] as [CardFormat, string][]} />
      {badEan && !!number && <Note tone="butter">{t('cards.badEan')}</Note>}
      <Field label={t('cards.name')} value={f.name} onChange={(v) => set({ name: v })} placeholder={t('cards.namePlaceholder')} />
      <Choice label={t('cards.chain')} value={f.chain_id} onChange={(v) => set({
        chain_id: v, name: f.name || (chains.data?.chains.find((c) => c.id === v)?.name ?? ''),
      })} options={chainOptions} />
      <Check label={t('cards.shared')} sub={t('cards.sharedSub')} value={f.shared} onChange={(v) => set({ shared: v })} />
      {save.error && <Note tone="rose">{save.error.message}</Note>}
      <Button label={t('cards.save')} disabled={!f.name.trim() || !number || badEan || save.isPending} onPress={() => save.mutate()} />
      {card && <Button kind="quiet" icon="trash" label={t('cards.remove')} disabled={remove.isPending} onPress={() => remove.mutate()} />}
    </SheetScroll>
  );
}

/** The phone's camera reads the card's own barcode; the format comes with it. */
function CardScanner({ onCode, onCancel }: { onCode: (code: string, format: string) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const [permission, requestPermission] = useCameraPermissions();
  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) void requestPermission();
  }, [permission, requestPermission]);
  return (
    <View style={{ gap: 8 }}>
      {permission?.granted && (
        <View style={{ height: 220, borderRadius: radii.card, overflow: 'hidden', backgroundColor: dark.ground }}>
          <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: CARD_CODES as never }}
            onBarcodeScanned={(r: BarcodeScanningResult) => r.data.trim() && onCode(r.data.trim(), String(r.type).toLowerCase())} />
        </View>
      )}
      <Text style={s.muted}>{t('cards.scanHint')}</Text>
      <Button small kind="quiet" label={t('common.cancel')} onPress={onCancel} />
    </View>
  );
}
