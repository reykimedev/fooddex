import { accents, dark, type StockItem } from '@fooddex/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { api } from './api';
import { Button, Choice, Field, s, Sheet, Text } from './ui';

/** Quick steps for how full the open package is; null is full (or not tracked). */
const fillSteps = [null, 75, 50, 25, 10] as const;
const sizeUnits = ['g', 'kg', 'ml', 'l', 'pcs'] as const;

const num = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

/** One package's size, "500 g", or null. */
export function packSize(i: { package_amount: number | null; package_unit: string | null }): string | null {
  return i.package_amount ? `${num(i.package_amount)} ${i.package_unit ?? ''}`.trim() : null;
}

/** "2 × 500 g" for a batch, or just the size for one package; null without a size. */
export function batchSize(i: StockItem): string | null {
  const size = packSize(i);
  if (!size) return null;
  return i.quantity > 1 && i.unit === 'pcs' ? `${num(i.quantity)} × ${size}` : size;
}

/** A small bar for how full the open package is; nothing when it is full. */
export function FillBar({ percent, width = 44 }: { percent: number | null; width?: number }) {
  const { t } = useTranslation();
  if (percent === null) return null;
  const colour = percent <= 25 ? accents.rose : percent <= 50 ? accents.butter : accents.mint;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }} accessibilityLabel={t('stock.fillLeft', { percent })}>
      <View style={{ width, height: 6, borderRadius: 3, backgroundColor: dark.line, overflow: 'hidden' }}>
        <View style={{ width: `${Math.max(4, percent)}%`, height: 6, borderRadius: 3, backgroundColor: colour }} />
      </View>
      <Text style={{ fontSize: 12, color: colour, fontWeight: '600' }}>{`${percent} %`}</Text>
    </View>
  );
}

/** Behind an item icon: the square fills from the bottom up to the level, like a jar. Nothing when full. */
export function FillBehind({ percent, colour }: { percent: number | null; colour: string }) {
  if (percent === null) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: `${Math.max(6, percent)}%`, backgroundColor: colour, opacity: 0.35 }} />
  );
}

/** Size and fill level of one batch: quick fill steps, the package size as bought. */
export function StockSheet({ item, onClose, onOpenPlace }: { item: StockItem | null; onClose: () => void; onOpenPlace?: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  // What is typed or picked, for the batch it was for; another batch starts from its own values.
  type Draft = { amount: string; unit: string; fill: number | null; other: string };
  const [draft, setDraft] = useState<(Draft & { id: number }) | null>(null);
  const start: Draft = {
    amount: item?.package_amount ? num(item.package_amount) : '',
    unit: item?.package_unit ?? 'g',
    fill: item?.fill_percent ?? null,
    other: item?.fill_percent != null && !fillSteps.includes(item.fill_percent as never) ? String(item.fill_percent) : '',
  };
  const d: Draft = draft && item && draft.id === item.id ? draft : start;
  const edit = (patch: Partial<Draft>) => item && setDraft({ ...d, ...patch, id: item.id });
  const save = useMutation({
    mutationFn: (patch: Parameters<typeof api.updateStock>[1]) => api.updateStock(item!.id, patch),
    onSuccess: () => qc.invalidateQueries(),
  });
  const pick = (fill: number | null) => { edit({ fill, other: '' }); save.mutate({ fill_percent: fill }); };
  // A typed percent ("35"), kept between 1 and 100; 100 is full.
  const saveOther = () => {
    const n = Math.round(Number(d.other.replace(',', '.').replace('%', '')));
    if (!d.other.trim() || !Number.isFinite(n)) return;
    const fill = Math.min(100, Math.max(1, n));
    const next = fill === 100 ? null : fill;
    if (next === d.fill && next === item?.fill_percent) return;
    edit({ fill: next, other: next === null ? '' : String(next) });
    save.mutate({ fill_percent: next });
  };
  const saveSize = () => {
    if (!item) return;
    const n = Number(d.amount.replace(',', '.'));
    const next = d.amount.trim() && n > 0 ? n : null;
    if (next === item.package_amount && (next === null || d.unit === item.package_unit)) return;
    save.mutate({ package_amount: next, package_unit: next === null ? null : d.unit });
  };
  const close = () => { saveOther(); saveSize(); setDraft(null); onClose(); };

  return (
    <Sheet open={!!item} onClose={close}>
      {item && (
        <View style={{ gap: 16 }}>
          <View>
            <Text style={s.muted}>{t('stock.title')}</Text>
            <Text style={{ fontSize: 20, fontWeight: '700' }} numberOfLines={1}>{item.product_name}</Text>
          </View>
          <View style={{ gap: 8 }}>
            <Choice label={t('stock.fill')} value={fillSteps.includes(d.fill as never) && !d.other ? (d.fill as (typeof fillSteps)[number]) : (-1 as never)}
              onChange={pick} options={fillSteps.map((v) => [v, v === null ? t('stock.full') : `${v} %`])} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ width: 110 }}>
                <Field value={d.other} onChange={(v) => edit({ other: v })} keyboard="numeric" placeholder={t('stock.otherPercent')} onSubmit={saveOther} />
              </View>
              <Text style={s.muted}>%</Text>
              <FillBar percent={d.fill} width={80} />
            </View>
          </View>
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
              <View style={{ width: 110 }}>
                <Field label={t('stock.size')} value={d.amount} onChange={(v) => edit({ amount: v })} keyboard="numeric" placeholder="500" onSubmit={saveSize} />
              </View>
              <View style={{ flex: 1 }}>
                <Choice value={d.unit} onChange={(v) => edit({ unit: v })} options={sizeUnits.map((u) => [u, u])} />
              </View>
            </View>
            <Text style={s.muted}>{t('stock.sizeHint')}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {onOpenPlace && <Button kind="quiet" label={t('stock.openPlace', { place: item.place_name })} style={{ flex: 1 }} onPress={() => { close(); onOpenPlace(); }} />}
            <Button label={t('common.done')} style={{ flex: 1 }} onPress={close} />
          </View>
        </View>
      )}
    </Sheet>
  );
}
