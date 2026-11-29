import { accents, ApiError, brand, dark, radii, suggestIcon, type Product } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from './api';
import { useNav } from './nav';
import { Button, Choice, Field, Glyph, Icon, IconButton, Note, s, Stepper, Text } from './ui';

type Mode = 'add' | 'use' | 'label';
type Found =
  | { kind: 'product'; product: Product; source: 'local' | 'open_food_facts' }
  | { kind: 'unknown'; barcode: string };

const productCodes = ['ean13', 'ean8', 'upc_a', 'upc_e'] as const;
const labelCodes = ['qr', 'code128', 'datamatrix', 'ean13', 'ean8'] as const;

/** Camera scanner (mockup "Scan"): add to stock, use up, or stick a label code on a box. */
export function ScanScreen({ mode: initial = 'add', placeId }: { mode?: Mode; placeId?: number }) {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [mode, setMode] = useState<Mode>(initial);
  const [torch, setTorch] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [manual, setManual] = useState(false);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<{ tone: 'mint' | 'butter' | 'rose'; text: string } | null>(null);
  const busy = useRef(false);
  const lastCode = useRef<{ code: string; at: number } | null>(null);

  useEffect(() => { if (permission && !permission.granted && permission.canAskAgain) requestPermission(); }, [permission, requestPermission]);

  const lookup = async (barcode: string) => {
    if (busy.current) return;
    busy.current = true;
    setMessage(null);
    try {
      if (mode === 'label') {
        if (!placeId) { setMessage({ tone: 'butter', text: t('scan.labelOpenBox') }); return; }
        const p = await api.updatePlace(placeId, { label_code: barcode });
        qc.invalidateQueries();
        setMessage({ tone: 'mint', text: t('scan.labelLinked', { place: p.name }) });
        setTimeout(() => nav.back(), 900);
        return;
      }
      // A box label opens the box (NFC and QR labels lead to the same place).
      if (!/^\d{8,14}$/.test(barcode)) {
        try {
          const box = await api.placeByLabel(barcode);
          nav.replace({ name: 'place', id: box.id });
        } catch {
          setMessage({ tone: 'rose', text: t('scan.unknownLabel') });
        }
        return;
      }
      const r = await api.byBarcode(barcode);
      setFound({ kind: 'product', product: r, source: r.found });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setFound({ kind: 'unknown', barcode });
      else setMessage({ tone: 'rose', text: e instanceof ApiError ? e.message : t('common.error') });
    } finally {
      busy.current = false;
    }
  };

  const onScan = (r: BarcodeScanningResult) => {
    if (found || manual) return;
    const now = Date.now();
    if (lastCode.current && lastCode.current.code === r.data && now - lastCode.current.at < 2500) return;
    lastCode.current = { code: r.data, at: now };
    lookup(r.data.trim());
  };

  const camera = Platform.OS !== 'web' && permission?.granted;
  return (
    <View style={{ flex: 1, backgroundColor: '#0C0D0B' }}>
      {camera && (
        <CameraView style={{ position: 'absolute', inset: 0 } as never} facing="back" enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: [...(mode === 'label' ? labelCodes : [...productCodes, 'qr'])] as never }}
          onBarcodeScanned={found || manual ? undefined : onScan} />
      )}
      {/* Top bar: close, mode, torch */}
      <View style={{ paddingTop: insets.top + 10, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <IconButton glyph="close" label={t('common.close')} onPress={nav.back} />
        <View style={{ flex: 1, flexDirection: 'row', gap: 4, padding: 4, borderRadius: radii.button, backgroundColor: 'rgba(21,22,19,0.85)' }}>
          {(['add', 'use', 'label'] as Mode[]).map((m) => (
            <Pressable key={m} onPress={() => { setMode(m); setFound(null); setMessage(null); }} accessibilityRole="tab" accessibilityState={{ selected: m === mode }}
              style={{ flex: 1, height: 36, borderRadius: radii.chip, backgroundColor: m === mode ? dark.text : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: m === mode ? dark.ink : dark.text, fontWeight: '700', fontSize: 13 }}>{t(`scan.mode.${m}`)}</Text>
            </Pressable>
          ))}
        </View>
        <IconButton glyph="torch" label={t('scan.torch')} light={torch} onPress={() => setTorch((v) => !v)} />
      </View>

      {/* Viewfinder */}
      {!found && !manual && (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 30 }}>
          <View style={{ width: 260, height: 170, borderRadius: radii.hero, borderWidth: 2, borderColor: 'rgba(236,235,230,0.85)', backgroundColor: camera ? 'transparent' : dark.surface, alignItems: 'center', justifyContent: 'center' }}>
            {!camera && <Glyph name="scan" size={48} color={dark.faint} />}
          </View>
          <Text style={{ color: dark.text, textAlign: 'center', fontSize: 15 }}>
            {!camera ? (permission && !permission.granted ? t('scan.noPermission') : t('scan.noCamera')) : t(`scan.hint.${mode}`)}
          </Text>
          {permission && !permission.granted && Platform.OS !== 'web' && <Button small kind="light" label={t('scan.allowCamera')} onPress={requestPermission} />}
          {message && <View style={{ alignSelf: 'stretch' }}><Note tone={message.tone}>{message.text}</Note></View>}
          <Button small kind="quiet" icon="edit" label={t('scan.typeCode')} onPress={() => setManual(true)} />
        </View>
      )}

      {manual && !found && (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end' }}>
          <Panel>
            <Text style={s.h2}>{t(mode === 'label' ? 'scan.typeLabel' : 'scan.typeCode')}</Text>
            <Field value={code} onChange={setCode} placeholder={mode === 'label' ? 'BOX-F2' : '7610000000000'} keyboard={mode === 'label' ? 'default' : 'numeric'} autoFocus
              onSubmit={() => code.trim() && lookup(code.trim())} />
            {message && <Note tone={message.tone}>{message.text}</Note>}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button kind="quiet" label={t('scan.useCamera')} style={{ flex: 1 }} onPress={() => { setManual(false); setMessage(null); }} />
              <Button label={t('scan.lookUp')} style={{ flex: 1 }} disabled={!code.trim()} onPress={() => lookup(code.trim())} />
            </View>
          </Panel>
        </KeyboardAvoidingView>
      )}

      {found && (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end' }}>
          {found.kind === 'product'
            ? <FoundPanel product={found.product} source={found.source} mode={mode} placeId={placeId}
                onDone={(text) => { setFound(null); setMessage({ tone: 'mint', text }); setCode(''); lastCode.current = null; qc.invalidateQueries(); }}
                onCancel={() => { setFound(null); lastCode.current = null; }} />
            : <UnknownPanel barcode={found.barcode} onCreated={(p) => setFound({ kind: 'product', product: p, source: 'local' })} onCancel={() => { setFound(null); lastCode.current = null; }} />}
        </KeyboardAvoidingView>
      )}
    </View>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  const bottom = useSafeAreaInsets().bottom;
  return (
    <View style={{ backgroundColor: dark.surface, borderTopLeftRadius: radii.bar, borderTopRightRadius: radii.bar, padding: 18, paddingBottom: 18 + bottom, gap: 14 }}>
      <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: dark.lineStrong }} />
      {children}
    </View>
  );
}

function FoundPanel({ product, source, mode, placeId, onDone, onCancel }: {
  product: Product; source: 'local' | 'open_food_facts'; mode: Mode; placeId?: number; onDone: (msg: string) => void; onCancel: () => void;
}) {
  const { t } = useTranslation();
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const stock = useQuery({ queryKey: ['stock', { product: product.id }], queryFn: () => api.stock({ product_id: product.id }) });
  const [qty, setQty] = useState(1);
  const [where, setWhere] = useState<number | null>(placeId ?? null);
  const [date, setDate] = useState('');
  const batches = stock.data ?? [];
  const have = batches.reduce((n, b) => n + b.quantity, 0);
  const haveWhere = [...new Set(batches.map((b) => b.place_name))].join(', ');
  const target = where ?? batches[0]?.place_id ?? places.data?.find((p) => p.kind === 'place')?.id ?? null;
  const expires = parseDate(date);

  const act = useMutation({
    mutationFn: async () => {
      if (mode === 'use') {
        let left = qty;
        let added = null;
        for (const b of batches) {
          if (left <= 0) break;
          const take = Math.min(b.quantity, left);
          const r = await api.useStock(b.id, take);
          added = r.added_to_list ?? added;
          left -= take;
        }
        return added ? t('scan.usedAndListed', { name: product.name }) : t('scan.used', { count: qty, name: product.name });
      }
      await api.addStock({ product_id: product.id, place_id: target!, quantity: qty, expires_on: expires });
      const name = places.data?.find((p) => p.id === target)?.name ?? '';
      return t('scan.added', { count: qty, name: product.name, place: name });
    },
    onSuccess: onDone,
  });

  const placeOptions = (places.data ?? []).map((p) => {
    const parent = places.data?.find((x) => x.id === p.parent_id);
    return [p.id, parent ? `${parent.name} · ${p.name}` : p.name] as [number, string];
  });

  return (
    <Panel>
      <View style={[s.row, { alignItems: 'flex-start' }]}>
        <View style={{ width: 64, height: 64, borderRadius: radii.card, backgroundColor: brand.green, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
          {product.image_url ? <Image source={{ uri: product.image_url }} style={{ width: 64, height: 64 }} /> : <Icon name={product.icon} size={32} color={accents.mint} />}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 18, fontWeight: '700' }}>{product.name}</Text>
          <Text style={s.muted}>{[product.brand, source === 'open_food_facts' ? t('scan.fromOff') : null, product.barcode].filter(Boolean).join(' · ')}</Text>
          <Text style={{ color: accents.mint, fontSize: 13, fontWeight: '600' }}>
            {have > 0 ? t('scan.youHave', { count: have, where: haveWhere }) : t('scan.noneAtHome')}
          </Text>
        </View>
        <IconButton glyph="close" label={t('common.close')} onPress={onCancel} size={36} />
      </View>
      {mode !== 'use' && (
        <>
          <Choice label={t('scan.location')} value={target} onChange={setWhere} options={placeOptions} />
          <Field label={t('scan.bestBefore')} value={date} onChange={setDate} placeholder="14.02.2027" keyboard="numeric"
            hint={date && !expires ? t('scan.dateHint') : undefined} />
        </>
      )}
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Stepper value={qty} onMinus={() => setQty((n) => Math.max(1, n - 1))} onPlus={() => setQty((n) => n + 1)} />
        <Button label={mode === 'use' ? t('scan.useN', { count: qty }) : t('scan.addN', { count: qty })} style={{ flex: 1, marginLeft: 14 }}
          disabled={act.isPending || (mode === 'use' ? have <= 0 : !target || (!!date && !expires))} onPress={() => act.mutate()} />
      </View>
      <Text style={s.muted}>{t('scan.keepScanning')}</Text>
    </Panel>
  );
}

function UnknownPanel({ barcode, onCreated, onCancel }: { barcode: string; onCreated: (p: Product) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Other');
  const create = useMutation({
    mutationFn: () => api.createProduct({ name: name.trim(), barcode, category, icon: suggestIcon(name) }),
    onSuccess: onCreated,
  });
  return (
    <Panel>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <View style={{ flex: 1 }}>
          <Text style={s.h2}>{t('scan.unknownTitle')}</Text>
          <Text style={s.muted}>{t('scan.unknownHint', { code: barcode })}</Text>
        </View>
        <IconButton glyph="close" label={t('common.close')} onPress={onCancel} size={36} />
      </View>
      <Field label={t('scan.productName')} value={name} onChange={setName} placeholder="Vollmilch 1 l" autoFocus />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Choice value={category} onChange={setCategory} options={(cats.data ?? ['Other']).map((c) => [c, c] as [string, string])} />
      </ScrollView>
      <Button label={t('scan.createProduct')} disabled={!name.trim() || create.isPending} onPress={() => create.mutate()} />
    </Panel>
  );
}

/** 14.02.2027, 14.2.27 or 2027-02-14 → 2027-02-14. */
function parseDate(v: string): string | null {
  const x = v.trim();
  if (!x) return null;
  let m = x.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return x;
  m = x.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2}|\d{4})$/);
  if (!m) return null;
  const y = m[3].length === 2 ? `20${m[3]}` : m[3];
  const d = new Date(`${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}
