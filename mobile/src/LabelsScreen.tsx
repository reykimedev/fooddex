import { accents, dark, light, placeMatches, radii, type Place } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Print from 'expo-print';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { api, onWeb, serverUrl } from './api';
import { useNav } from './nav';
import { formats, labelLink, labelsHtml, perSheet, qrPath, type LabelData, type LabelFormat } from './labels';
import { BackHeader, Button, Card, Check, Choice, Empty, Field, Glyph, Icon, s, SectionTitle, Stepper, Text } from './ui';

/** Print labels for places and boxes: A4 sticker sheets in three sizes, or a label-printer roll. */
export function LabelsScreen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const [format, setFormat] = useState<LabelFormat>('medium');
  const [skip, setSkip] = useState(0);
  const [onlyNew, setOnlyNew] = useState(false);
  const [off, setOff] = useState<Set<number>>(new Set());
  // A long list of places and boxes: the search narrows it, and only what it shows is printed (#98).
  const [q, setQ] = useState('');

  const all = useMemo(() => places.data ?? [], [places.data]);
  const byId = useMemo(() => new Map(all.map((p) => [p.id, p])), [all]);
  const key = q.trim();
  const shown = all.filter((p) => (!onlyNew || !p.label_code) && placeMatches(p, byId, key));
  const tops = all.filter((p) => p.parent_id === null);
  const picked = shown.filter((p) => !off.has(p.id));
  const toggle = (id: number) => setOff((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const sheet = format !== 'roll';
  const n = perSheet(format);

  const print = useMutation({
    mutationFn: async () => {
      const coded = await api.makeLabels(picked.map((p) => p.id));
      const server = serverUrl();
      const labels: LabelData[] = coded.map((p) => ({ place: p, parent: p.parent_id ? byId.get(p.parent_id) ?? null : null, link: labelLink(server, p.label_code!) }));
      await printHtml(labelsHtml(labels, format, sheet ? skip : 0), format);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['places'] }),
  });

  const row = (p: Place, inner: boolean) => (
    <View key={p.id} style={{ paddingLeft: inner ? 28 : 0 }}>
      <Check label={p.name} value={!off.has(p.id)} onChange={() => toggle(p.id)}
        sub={p.label_code ? t('labels.hasCode', { code: p.label_code }) : t('labels.noCode')} />
    </View>
  );

  return (
    <View style={s.screen}>
      <BackHeader title={t('labels.title')} kicker={t('labels.selected', { count: picked.length })} />
      <ScrollView contentContainerStyle={s.content}>
        <Text style={s.muted}>{t('labels.hint')}</Text>
        <Choice label={t('labels.format')} value={format} onChange={(f) => { setFormat(f); setSkip(0); }}
          options={(['small', 'medium', 'large', 'roll'] as LabelFormat[]).map((f) => [f, t(`labels.${f}`, { count: perSheet(f) })])} />
        <Preview place={picked[0] ?? all[0]} parent={picked[0]?.parent_id ? byId.get(picked[0].parent_id) ?? null : null} format={format} />
        {sheet && (
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '500' }}>{t('labels.startAt', { n: skip + 1 })}</Text>
              <Text style={s.muted}>{t('labels.startHint')}</Text>
            </View>
            <Stepper value={skip + 1} onMinus={() => setSkip(Math.max(0, skip - 1))} onPlus={() => setSkip(Math.min(n - 1, skip + 1))} />
          </View>
        )}
        <Button icon="qr" label={t('labels.print', { count: picked.length })} disabled={!picked.length || print.isPending} onPress={() => print.mutate()} />
        {print.isError && <Text style={{ color: accents.rose }}>{t('labels.failed')}</Text>}
        {sheet && picked.length > 0 && <Text style={s.muted}>{t('labels.sheets', { count: Math.ceil((picked.length + skip) / n) })}</Text>}

        <SectionTitle action={off.size ? t('labels.all') : t('labels.none')} onAction={() => setOff(off.size ? new Set() : new Set(all.map((p) => p.id)))}>
          {t('labels.which')}
        </SectionTitle>
        <Card style={{ paddingVertical: 4, gap: 0 }}>
          <Check label={t('labels.onlyNew')} value={onlyNew} onChange={setOnlyNew} />
        </Card>
        {all.length > 8 && <Field value={q} onChange={setQ} placeholder={t('labels.search')} />}
        {places.isSuccess && shown.length === 0 && <Empty>{key ? t('labels.noMatch', { q: key }) : t('labels.nothing')}</Empty>}
        {shown.length > 0 && (
          <Card style={{ paddingVertical: 4, gap: 0 }}>
            {tops.map((p) => {
              const boxes = shown.filter((b) => b.parent_id === p.id);
              if (!shown.includes(p) && !boxes.length) return null;
              return (
                <View key={p.id}>
                  {shown.includes(p) ? row(p, false) : <Text style={[s.muted, { paddingVertical: 10 }]}>{p.name}</Text>}
                  {boxes.map((b) => row(b, true))}
                </View>
              );
            })}
          </Card>
        )}
      </ScrollView>
    </View>
  );
}

/** One label, drawn to scale, so the size choice is easy to judge. */
function Preview({ place, parent, format }: { place: Place | undefined; parent: Place | null; format: LabelFormat }) {
  const { t } = useTranslation();
  if (!place) return null;
  const f = formats[format];
  const scale = Math.min(3.2, 300 / f.w); // points per mm, capped so the large label fits a phone
  const h = f.h * scale;
  const qr = qrPath(`https://example/l/${place.label_code ?? 'preview'}`);
  const big = f.h >= 35;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontSize: 12, color: dark.muted }}>{t('labels.preview', { w: f.w, h: f.h })}</Text>
      <View style={{ width: f.w * scale, height: h, backgroundColor: light.surface, borderRadius: radii.badge, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' }}>
        <View style={{ width: 1.2 * scale, alignSelf: 'stretch', backgroundColor: accents[place.colour] }} />
        <Svg width={h * 0.84} height={h * 0.84} viewBox={`0 0 ${qr.size} ${qr.size}`} style={{ marginHorizontal: h * 0.05 }}>
          <Path d={qr.d} fill={light.ink} />
        </Svg>
        <View style={{ flex: 1, gap: 2, paddingRight: 6 }}>
          <Icon name={place.icon} size={Math.max(12, h * (big ? 0.2 : 0.22))} color={light.ink} />
          <Text numberOfLines={2} style={{ color: light.ink, fontWeight: '700', fontSize: Math.max(9, h * (big ? 0.15 : 0.2)) }}>{place.name}</Text>
          {parent && <Text numberOfLines={1} style={{ color: light.muted, fontSize: Math.max(8, h * (big ? 0.09 : 0.12)) }}>{parent.name}</Text>}
        </View>
      </View>
    </View>
  );
}

/** The browser prints from a hidden frame; the phone opens Android's print dialog (printer or PDF). */
async function printHtml(html: string, format: LabelFormat) {
  if (!onWeb) {
    const f = formats[format];
    // expo-print takes the page size in points (1 mm = 72 / 25.4 pt).
    const pt = (mm: number) => Math.round((mm * 72) / 25.4);
    await Print.printAsync(format === 'roll' ? { html, width: pt(f.w), height: pt(f.h) } : { html, width: pt(210), height: pt(297) });
    return;
  }
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(frame);
  await new Promise<void>((done) => { frame.onload = () => done(); frame.srcdoc = html; });
  frame.contentWindow?.focus();
  frame.contentWindow?.print();
  setTimeout(() => frame.remove(), 60_000);
}

/** A printed label's link (/l/<code>) opened in the browser: find its box and open it. */
export function LabelLinkScreen({ code }: { code: string }) {
  const { t } = useTranslation();
  const nav = useNav();
  const found = useQuery({ queryKey: ['label', code], queryFn: () => api.placeByLabel(code) });
  const id = found.data?.id;
  useEffect(() => { if (id) nav.replace({ name: 'place', id }); }, [id, nav]);
  return (
    <View style={s.screen}>
      <BackHeader title={t('labels.opening')} />
      <View style={s.content}>
        {found.isError ? <Empty>{t('labels.unknown', { code })}</Empty> : (
          <View style={[s.row, { gap: 8 }]}><Glyph name="qr" size={18} color={dark.muted} /><Text style={s.muted}>{code}</Text></View>
        )}
      </View>
    </View>
  );
}
