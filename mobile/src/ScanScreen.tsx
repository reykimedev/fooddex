import { accents, ApiError, brand, dark, radii, type HistoryEntry, type Place, type Product } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Keyboard, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DatePicker } from './DatePicker';
import { api } from './api';
import { CheckPanel, CheckResults } from './CheckPanel';
import { AddPhoto, NewProductForm } from './NewProduct';
import { useNav } from './nav';
import { ShareOff } from './ShareOff';
import { showViewfinder } from './scanLayout';
import { usePullToClose } from './PullToClose';
import { storage } from './storage';
import { FillPicker } from './StockSheet';
import { Button, Choice, Field, Glyph, Icon, IconButton, Note, s, Stepper, Text, useKeyboardHeight } from './ui';

/** What the screen was opened for. The scan itself decides the rest. */
type Mode = 'add' | 'use' | 'label' | 'check';
type Tab = 'items' | 'check' | 'labels';
type Action = 'add' | 'use';
type Found =
  | { kind: 'product'; product: Product; source: 'local' | 'open_food_facts'; code: string }
  | { kind: 'unknown'; code: string }
  | { kind: 'check'; productId: number; entry?: HistoryEntry }
  | { kind: 'checkUnknown'; code: string }
  | { kind: 'label'; code: string };
type Message = { tone: 'mint' | 'butter' | 'rose'; text: string };

const productCodes = ['ean13', 'ean8', 'upc_a', 'upc_e'] as const;
const labelCodes = ['qr', 'code128', 'datamatrix', 'ean13', 'ean8'] as const;
/** The "new box or place" chip in a place picker. */
const web = Platform.OS === 'web';
const NEW = -1;
// Where the last scan went, so a new product goes there too instead of the first place (#80).
const LAST_PLACE_KEY = 'scan.lastPlace';

/**
 * Camera scanner (mockup "Scan"). "Items" scans products and then asks what to do: add, use up, or
 * use the code as a box label. "Check" scans or searches a product to see whether it is at home, what
 * the household thought of it and whether it is on never buy; it never adds anything. "Labels" scans box and place labels: a known one opens its box, a new
 * one is linked to a box or place, or to a new one.
 */
export function ScanScreen({ mode: initial = 'add', placeId }: { mode?: Mode; placeId?: number }) {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const typing = useKeyboardHeight() > 0;
  const [permission, requestPermission] = useCameraPermissions();
  const [tab, setTab] = useState<Tab>(initial === 'label' ? 'labels' : initial === 'check' ? 'check' : 'items');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState<Action>(initial === 'use' ? 'use' : 'add');
  const [torch, setTorch] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [manual, setManual] = useState(false);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<Message | null>(null);
  const busy = useRef(false);
  const lastCode = useRef<{ code: string; at: number } | null>(null);
  const firstRead = useRef<{ code: string; at: number } | null>(null);
  // Last camera read, shown as the frame colour and a short note above it.
  const [read, setRead] = useState<{ ok: boolean; text: string } | null>(null);
  const readTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showRead = (ok: boolean, text: string) => {
    setRead((r) => (r?.ok === ok && r.text === text ? r : { ok, text }));
    if (readTimer.current) clearTimeout(readTimer.current);
    readTimer.current = setTimeout(() => setRead(null), 1800);
  };
  useEffect(() => () => { if (readTimer.current) clearTimeout(readTimer.current); }, []);

  // Ask for the camera once. The browser never scans with it, so it is not asked there: asking again
  // on every answer looped without a camera (#89).
  const asked = useRef(false);
  useEffect(() => {
    if (web || asked.current || !permission || permission.granted || !permission.canAskAgain) return;
    asked.current = true;
    requestPermission().catch(() => undefined);
  }, [permission, requestPermission]);

  const reset = () => { setFound(null); lastCode.current = null; };
  const done = (msg: Message) => { reset(); setMessage(msg); setCode(''); qc.invalidateQueries(); };

  const linkHere = async (label: string) => {
    const p = await api.updatePlace(placeId!, { label_code: label });
    qc.invalidateQueries();
    setMessage({ tone: 'mint', text: t('scan.labelLinked', { place: p.name }) });
    setTimeout(() => nav.back(), 900);
  };

  const lookup = async (barcode: string) => {
    if (busy.current) return;
    busy.current = true;
    setMessage(null);
    try {
      // Opened from a box to give it a label: link the code straight away.
      if (tab === 'labels' && placeId) return await linkHere(barcode);
      // A label (or anything in the Labels tab) opens its box, or offers to link it.
      if (tab === 'labels' || !/^\d{8,14}$/.test(barcode)) {
        try {
          const box = await api.placeByLabel(barcode);
          nav.replace({ name: 'place', id: box.id });
        } catch {
          setFound({ kind: 'label', code: barcode });
        }
        return;
      }
      if (!productCodeOk(barcode)) {
        setMessage({ tone: 'butter', text: t('scan.badCode', { code: barcode }) });
        return;
      }
      if (tab === 'check') {
        try {
          const h = await checkByBarcode(barcode);
          setFound({ kind: 'check', productId: h.product.id, entry: h });
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 404)) throw e;
          // Never scanned here: ask Open Food Facts. Found there, the server adds it to the history at once.
          try {
            const p = await byBarcode(barcode);
            setFound({ kind: 'check', productId: p.id });
          } catch (e2) {
            if (e2 instanceof ApiError && e2.status === 404) setFound({ kind: 'checkUnknown', code: gtin13(barcode) });
            else throw e2;
          }
        }
        return;
      }
      const r = await byBarcode(barcode);
      setFound({ kind: 'product', product: r, source: r.found, code: barcode });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setFound({ kind: 'unknown', code: gtin13(barcode) });
      else setMessage({ tone: 'rose', text: e instanceof ApiError ? e.message : t('common.error') });
    } finally {
      busy.current = false;
    }
  };

  const asLabel = async (label: string) => {
    if (placeId) {
      try { await linkHere(label); } catch (e) { setMessage({ tone: 'rose', text: e instanceof ApiError ? e.message : t('common.error') }); }
      return;
    }
    setFound({ kind: 'label', code: label });
  };

  const onScan = (r: BarcodeScanningResult) => {
    if (found || manual) return;
    const data = r.data.trim();
    const now = Date.now();
    // A product code with a wrong length or check digit is a misread: say so and keep reading.
    if (tab === 'items' && /^\d+$/.test(data) && !productCodeOk(data)) {
      showRead(false, [8, 12, 13, 14].includes(data.length) ? t('scan.read.checksum') : t('scan.read.length', { count: data.length }));
      return;
    }
    // Act only once two frames in a row agree, so one bad frame can't open "New product".
    const first = firstRead.current;
    if (!first || first.code !== data || now - first.at > 1500) {
      firstRead.current = { code: data, at: now };
      return;
    }
    firstRead.current = null;
    showRead(true, t('scan.read.ok', { code: data }));
    if (lastCode.current && lastCode.current.code === data && now - lastCode.current.at < 2500) return;
    lastCode.current = { code: data, at: now };
    lookup(data);
  };

  const camera = !web && permission?.granted;
  return (
    <View style={{ flex: 1, backgroundColor: '#0C0D0B' }}>
      {camera && (
        <CameraView style={{ position: 'absolute', inset: 0 } as never} facing="back" enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: [...(tab === 'labels' ? labelCodes : [...productCodes, 'qr'])] as never }}
          onBarcodeScanned={found || manual ? undefined : onScan} />
      )}
      {/* Top bar: close, Items / Labels, torch */}
      <View style={{ paddingTop: insets.top + 10, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <IconButton glyph="close" label={t('common.close')} onPress={nav.back} />
        <Segmented style={{ flex: 1, backgroundColor: 'rgba(21,22,19,0.85)' }} value={tab} role="tab"
          onChange={(v) => { setTab(v); reset(); setMessage(null); }}
          options={[['items', t('scan.tab.items')], ['check', t('scan.tab.check')], ['labels', t('scan.tab.labels')]]} />
        {!web && <IconButton glyph="torch" label={t('scan.torch')} light={torch} onPress={() => setTorch((v) => !v)} />}
      </View>

      {/* Viewfinder (hidden while typing or searching in Check, so the field and the results have room) */}
      {showViewfinder({ tab, found: !!found, manual, search, typing }) && (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 30 }}>
          {camera && (
            <View style={{ minHeight: 30, paddingHorizontal: 12, paddingVertical: 5, borderRadius: radii.chip, justifyContent: 'center',
              backgroundColor: read ? 'rgba(21,22,19,0.85)' : 'transparent' }} accessibilityLiveRegion="polite">
              {read && <Text style={{ color: read.ok ? accents.mint : accents.rose, fontWeight: '700', fontSize: 13, textAlign: 'center' }}>{read.text}</Text>}
            </View>
          )}
          <View style={{ width: 260, height: 170, borderRadius: radii.hero, borderWidth: read ? 3 : 2,
            borderColor: read ? (read.ok ? accents.mint : accents.rose) : 'rgba(236,235,230,0.85)', backgroundColor: camera ? 'transparent' : dark.surface, alignItems: 'center', justifyContent: 'center' }}>
            {!camera && <Glyph name="scan" size={48} color={dark.faint} />}
            {camera && read && (
              <View style={{ width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: read.ok ? accents.mint : accents.rose }}>
                <Glyph name={read.ok ? 'check' : 'alert'} size={30} color={dark.ink} stroke={2.5} />
              </View>
            )}
          </View>
          <Text style={{ color: dark.text, textAlign: 'center', fontSize: 15 }}>
            {web ? t('scan.webNoCamera') : !camera ? (permission && !permission.granted ? t('scan.noPermission') : t('scan.noCamera')) : t(`scan.hint.${tab}`)}
          </Text>
          {permission && !permission.granted && !web && <Button small kind="light" label={t('scan.allowCamera')} onPress={requestPermission} />}
          {message && tab !== 'check' && <View style={{ alignSelf: 'stretch' }}><Note tone={message.tone}>{message.text}</Note></View>}
          {tab !== 'check' && <Button small kind="quiet" icon="edit" label={t(tab === 'labels' ? 'scan.typeLabel' : 'scan.typeCode')} onPress={() => setManual(true)} />}
        </View>
      )}

      {/* Check: a search field under the camera; a barcode typed here is looked up as if scanned. */}
      {tab === 'check' && !found && !manual && (
        // A pull down from the top of the results ends the search and brings the viewfinder back.
        <Sheet onPullClose={() => { setSearch(''); Keyboard.dismiss(); }}>
          <Field value={search} onChange={setSearch} placeholder={t('history.searchPlaceholder')}
            onSubmit={() => { const v = search.trim(); if (/^\d{8,14}$/.test(v)) lookup(v); }} />
          {message && <Note tone={message.tone}>{message.text}</Note>}
          {/* Picking a result ends the search: put the keyboard away, Android leaves it open over the panel. */}
          <CheckResults q={search.trim()} onPick={(productId, entry) => { Keyboard.dismiss(); setFound({ kind: 'check', productId, entry }); }} />
        </Sheet>
      )}

      {manual && !found && (
        <Sheet>
          <Text style={s.h2}>{t(tab === 'labels' ? 'scan.typeLabel' : 'scan.typeCode')}</Text>
          <Field value={code} onChange={setCode} placeholder={tab === 'labels' ? 'BOX-F2' : '7610000000000'} keyboard={tab === 'labels' ? 'default' : 'numeric'} autoFocus
            onSubmit={() => code.trim() && lookup(code.trim())} />
          {message && <Note tone={message.tone}>{message.text}</Note>}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button kind="quiet" label={t('scan.useCamera')} style={{ flex: 1 }} onPress={() => { setManual(false); setMessage(null); }} />
            <Button label={t('scan.lookUp')} style={{ flex: 1 }} disabled={!code.trim()} onPress={() => lookup(code.trim())} />
          </View>
        </Sheet>
      )}

      {found?.kind === 'product' && (
        <FoundPanel product={found.product} source={found.source} action={action} onAction={setAction} placeId={placeId}
          onLabel={() => asLabel(found.code)} onDone={(text) => done({ tone: 'mint', text })} onCancel={reset} />
      )}
      {found?.kind === 'unknown' && (
        <UnknownPanel barcode={found.code} onLabel={() => asLabel(found.code)} onCancel={reset} onRescan={() => { reset(); setManual(false); }}
          onCreated={(p) => setFound({ kind: 'product', product: p, source: 'local', code: found.code })} />
      )}
      {found?.kind === 'check' && (
        <Sheet><CheckPanel key={found.productId} productId={found.productId} initial={found.entry} onClose={reset} /></Sheet>
      )}
      {found?.kind === 'checkUnknown' && (
        <CheckUnknownPanel code={found.code} onClose={reset}
          onAdded={(h) => setFound({ kind: 'check', productId: h.product.id, entry: h })} />
      )}
      {found?.kind === 'label' && (
        <LabelPanel code={found.code} onCancel={reset}
          onLinked={(p) => done({ tone: 'mint', text: t('scan.labelLinked', { place: p.name }) })} />
      )}
    </View>
  );
}

/** Bottom sheet over the camera. It rises above the keyboard and scrolls when it is taller than the space left. */
function Sheet({ children, onPullClose }: { children: React.ReactNode; onPullClose?: () => void }) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const pull = usePullToClose(() => onPullClose?.());
  return (
    <View style={{ flex: 1, justifyContent: 'flex-end', paddingTop: 12, paddingBottom: keyboard }}>
      <ScrollView style={{ flexGrow: 0, backgroundColor: dark.surface, borderTopLeftRadius: radii.bar, borderTopRightRadius: radii.bar }}
        contentContainerStyle={{ padding: 18, paddingBottom: 18 + (keyboard ? 0 : insets.bottom), gap: 14 }}
        keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} {...(onPullClose ? pull : {})}>
        <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: dark.lineStrong }} />
        {children}
      </ScrollView>
    </View>
  );
}

function Segmented<T extends string>({ value, options, onChange, role = 'radio', style }: {
  value: T; options: [T, string][]; onChange: (v: T) => void; role?: 'tab' | 'radio'; style?: object;
}) {
  return (
    <View style={[{ flexDirection: 'row', gap: 4, padding: 4, borderRadius: radii.button, backgroundColor: dark.ground }, style]}>
      {options.map(([key, text]) => {
        const on = key === value;
        return (
          <Pressable key={key} onPress={() => onChange(key)} accessibilityRole={role} accessibilityState={{ selected: on }}
            style={{ flex: 1, height: 36, borderRadius: radii.chip, backgroundColor: on ? dark.text : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: on ? dark.ink : dark.text, fontWeight: '700', fontSize: 13 }}>{text}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function placeLabel(p: Place, all: Place[]) {
  const parent = all.find((x) => x.id === p.parent_id);
  return parent ? `${parent.name} · ${p.name}` : p.name;
}

type NewPlace = { name: string; kind: 'box' | 'place'; parent: number | null };

function newPlaceReady(n: NewPlace) {
  return !!n.name.trim() && (n.kind === 'place' || n.parent != null);
}

function createPlace(n: NewPlace, label_code?: string) {
  return api.createPlace({ name: n.name.trim(), kind: n.kind, parent_id: n.kind === 'box' ? n.parent : null, ...(label_code ? { label_code } : {}) });
}

/** Name, box or place, and for a box the place it sits in. */
function NewPlaceFields({ value, onChange, places }: { value: NewPlace; onChange: (n: NewPlace) => void; places: Place[] }) {
  const { t } = useTranslation();
  const parents = places.filter((p) => p.kind === 'place');
  return (
    <View style={{ gap: 10, padding: 12, borderRadius: radii.card, borderWidth: 1, borderColor: dark.lineStrong }}>
      <Segmented value={value.kind} onChange={(kind) => onChange({ ...value, kind })}
        options={[['box', t('scan.newBox')], ['place', t('scan.newPlaceKind')]]} />
      <Field label={t('scan.newName')} value={value.name} onChange={(name) => onChange({ ...value, name })}
        placeholder={t(value.kind === 'box' ? 'scan.newBoxExample' : 'scan.newPlaceExample')} />
      {value.kind === 'box' && (parents.length
        ? <Choice label={t('scan.newIn')} value={value.parent} onChange={(parent) => onChange({ ...value, parent })}
            options={parents.map((p) => [p.id, p.name] as [number, string])} />
        : <Text style={s.muted}>{t('scan.newNoPlace')}</Text>)}
    </View>
  );
}

/** The "new box or place" draft: a box in the current place (or the first place) unless the user picks otherwise. */
function useNewPlace(places: Place[] | undefined, placeId?: number) {
  const [edit, setEdit] = useState<Partial<NewPlace>>({});
  const here = places?.find((p) => p.id === placeId);
  const parent = here ? (here.kind === 'place' ? here.id : here.parent_id) : places?.find((p) => p.kind === 'place')?.id ?? null;
  const noPlaces = !!places && !places.some((p) => p.kind === 'place');
  const value: NewPlace = { name: edit.name ?? '', kind: noPlaces ? 'place' : edit.kind ?? 'box', parent: edit.parent ?? parent };
  return [value, setEdit as (n: NewPlace) => void] as const;
}

function FoundPanel({ product, source, action, onAction, placeId, onLabel, onDone, onCancel }: {
  product: Product; source: 'local' | 'open_food_facts'; action: Action; onAction: (a: Action) => void; placeId?: number;
  onLabel: () => void; onDone: (msg: string) => void; onCancel: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const stock = useQuery({ queryKey: ['stock', { product: product.id }], queryFn: () => api.stock({ product_id: product.id }) });
  const [qty, setQty] = useState(1);
  const [where, setWhere] = useState<number | null>(placeId ?? null);
  const [draft, setDraft] = useNewPlace(places.data, placeId);
  const [expires, setExpires] = useState<string | null>(null);
  const [fill, setFill] = useState<number | null>(null); // null: a full package, the default for a scanned one
  const batches = stock.data ?? [];
  const have = batches.reduce((n, b) => n + b.quantity, 0);
  const haveWhere = [...new Set(batches.map((b) => b.place_name))].join(', ');
  const [lastPlace, setLastPlace] = useState<number | null>(null);
  useEffect(() => { storage.get(LAST_PLACE_KEY).then((v) => v && setLastPlace(Number(v))).catch(() => undefined); }, []);
  const last = places.data?.find((p) => p.id === lastPlace)?.id;
  const target = where ?? batches[0]?.place_id ?? last ?? places.data?.find((p) => p.kind === 'place')?.id ?? (places.data?.length ? null : NEW);

  const act = useMutation({
    mutationFn: async () => {
      if (action === 'use') {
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
      let place = places.data?.find((p) => p.id === target);
      if (target === NEW) {
        place = await createPlace(draft);
        qc.invalidateQueries({ queryKey: ['places'] });
      }
      await api.addStock({ product_id: product.id, place_id: place!.id, quantity: qty, expires_on: expires, fill_percent: fill });
      void storage.set(LAST_PLACE_KEY, String(place!.id)).catch(() => undefined);
      return t('scan.added', { count: qty, name: product.name, place: place!.name });
    },
    onSuccess: onDone,
  });

  const all = places.data ?? [];
  const placeOptions: [number, string][] = [...all.map((p) => [p.id, placeLabel(p, all)] as [number, string]), [NEW, t('scan.newPlace')]];
  const addReady = target != null && (target !== NEW || newPlaceReady(draft));

  return (
    <Sheet>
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
      <AddPhoto product={product} />
      <ShareOff product={product} />
      <Segmented value={action} onChange={(a) => (a === 'label' ? onLabel() : onAction(a))}
        options={[['add', t('scan.mode.add')], ['use', t('scan.mode.use')], ['label', t('scan.mode.label')]] as ['add' | 'use' | 'label', string][]} />
      {action === 'add' && (
        <>
          <Choice label={t('scan.location')} value={target} onChange={setWhere} options={placeOptions} />
          {target === NEW && <NewPlaceFields value={draft} onChange={setDraft} places={all} />}
          <DatePicker label={t('scan.bestBefore')} value={expires} onChange={setExpires} />
          <FillPicker value={fill} onChange={setFill} />
        </>
      )}
      {action === 'use' && have <= 0 && <Note tone="butter">{t('scan.nothingToUse')}</Note>}
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Stepper value={qty} onMinus={() => setQty((n) => Math.max(1, n - 1))} onPlus={() => setQty((n) => n + 1)} />
        <Button label={action === 'use' ? t('scan.useN', { count: qty }) : t('scan.addN', { count: qty })} style={{ flex: 1, marginLeft: 14 }}
          disabled={act.isPending || (action === 'use' ? have <= 0 : !addReady)} onPress={() => act.mutate()} />
      </View>
      {act.error && <Note tone="rose">{act.error instanceof ApiError ? act.error.message : t('common.error')}</Note>}
      <Text style={s.muted}>{t('scan.keepScanning')}</Text>
    </Sheet>
  );
}

/** A label code that is not linked yet: pick its box or place, or make a new one. */
function LabelPanel({ code, onLinked, onCancel }: { code: string; onLinked: (p: Place) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const all = places.data ?? [];
  const [where, setWhere] = useState<number | null>(null);
  const [draft, setDraft] = useNewPlace(places.data);
  const target = where ?? (places.data && !all.length ? NEW : null);
  const link = useMutation({
    mutationFn: () => (target === NEW ? createPlace(draft, code) : api.updatePlace(target!, { label_code: code })),
    onSuccess: onLinked,
  });
  const free = all.filter((p) => !p.label_code);
  const options: [number, string][] = [...free.map((p) => [p.id, placeLabel(p, all)] as [number, string]), [NEW, t('scan.newPlace')]];
  return (
    <Sheet>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <View style={{ flex: 1 }}>
          <Text style={s.h2}>{t('scan.labelTitle')}</Text>
          <Text style={s.muted}>{t('scan.labelHint', { code })}</Text>
        </View>
        <IconButton glyph="close" label={t('common.close')} onPress={onCancel} size={36} />
      </View>
      <Choice label={t('scan.labelFor')} value={target} onChange={setWhere} options={options} />
      {target === NEW && <NewPlaceFields value={draft} onChange={setDraft} places={all} />}
      {link.error && <Note tone="rose">{link.error instanceof ApiError ? link.error.message : t('common.error')}</Note>}
      <Button label={t('scan.labelLink')} disabled={link.isPending || target == null || (target === NEW && !newPlaceReady(draft))} onPress={() => link.mutate()} />
    </Sheet>
  );
}

/**
 * Nobody knows this code: not the household, not Open Food Facts (asked already, see lookup).
 * A name is enough to add it to the history.
 */
function CheckUnknownPanel({ code, onAdded, onClose }: { code: string; onAdded: (h: HistoryEntry) => void; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Sheet>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <View style={{ flex: 1 }}>
          <Text style={s.h2}>{t('history.unknown')}</Text>
          <Text style={s.muted}>{t('history.notFoundHint', { code })}</Text>
        </View>
        <IconButton glyph="close" label={t('common.close')} onPress={onClose} size={36} />
      </View>
      <NewProductForm barcode={code} submitLabel={t('history.add')}
        onCreated={async (p) => onAdded(await api.addToHistory(p.id))} />
      <Button kind="outline" icon="scan" label={t('scan.scanAgain')} onPress={onClose} />
    </Sheet>
  );
}

function UnknownPanel({ barcode, onCreated, onLabel, onRescan, onCancel }: {
  barcode: string; onCreated: (p: Product) => void; onLabel: () => void; onRescan: () => void; onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Sheet>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <View style={{ flex: 1 }}>
          <Text style={s.h2}>{t('scan.unknownTitle')}</Text>
          <Text style={s.muted}>{t('scan.unknownHint', { code: barcode })}</Text>
        </View>
        <IconButton glyph="close" label={t('common.close')} onPress={onCancel} size={36} />
      </View>
      <Text style={{ fontSize: 22, fontWeight: '700', letterSpacing: 2, textAlign: 'center' }}>{barcode}</Text>
      <Button kind="outline" icon="scan" label={t('scan.scanAgain')} onPress={onRescan} />
      <NewProductForm barcode={barcode} submitLabel={t('scan.createProduct')} onCreated={onCreated} />
      <Button kind="quiet" icon="qr" label={t('scan.useAsLabel')} onPress={onLabel} />
    </Sheet>
  );
}

/** Mod-10 check digit used by EAN-8, UPC-A, EAN-13 and GTIN-14. */
function gtinOk(code: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(code)) return false;
  const digits = [...code].map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((n, d, i) => n + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** UPC-E (8 digits) carries the check digit of its long UPC-A form. */
function upcEOk(code: string): boolean {
  const m = code.match(/^([01])(\d{6})(\d)$/);
  if (!m) return false;
  const [n, x, c] = [m[1], m[2], m[3]];
  const last = Number(x[5]);
  const body = last <= 2 ? `${x.slice(0, 2)}${last}0000${x.slice(2, 5)}`
    : last === 3 ? `${x.slice(0, 3)}00000${x.slice(3, 5)}`
      : last === 4 ? `${x.slice(0, 4)}00000${x[4]}`
        : `${x.slice(0, 5)}0000${last}`;
  return gtinOk(`${n}${body}${c}`);
}

/** A product barcode whose length and check digit add up. */
export function productCodeOk(code: string): boolean {
  return gtinOk(code) || upcEOk(code);
}

/** UPC-A (12 digits) is the same product as the EAN-13 with a leading 0; the camera may read it either way. */
export function gtin13(code: string): string {
  return code.length === 12 ? `0${code}` : code;
}

/** Look a product up by its EAN-13 form first, then as read (products saved before this had either). */
async function byBarcode(code: string) {
  const norm = gtin13(code);
  try {
    return await api.byBarcode(norm);
  } catch (e) {
    if (norm !== code && e instanceof ApiError && e.status === 404) return api.byBarcode(code);
    throw e;
  }
}

/** The Check view for a barcode, by its EAN-13 form first, then as read (like byBarcode, but adds nothing). */
async function checkByBarcode(code: string) {
  const norm = gtin13(code);
  try {
    return await api.checkBarcode(norm);
  } catch (e) {
    if (norm !== code && e instanceof ApiError && e.status === 404) return api.checkBarcode(code);
    throw e;
  }
}
