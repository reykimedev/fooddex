import { accents, categoryColour, dark, itemIcon, radii, type StockItem } from '@fooddex/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { api } from './api';
import { useNav } from './nav';
import { Button, Check, Choice, Field, Glyph, Icon, s, SectionTitle, Sheet, Text } from './ui';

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

/** A typed percent, the same size as the quick-step chips beside it (fixed width, chip height). */
function PercentInput({ value, onChange, onSubmit }: { value: string; onChange: (v: string) => void; onSubmit?: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 84 }}>
        <Field value={value} onChange={onChange} keyboard="numeric" placeholder={t('stock.otherPercent')} onSubmit={onSubmit}
          style={{ height: 36, borderRadius: radii.chip, borderWidth: 1, paddingHorizontal: 10, fontSize: 13, textAlign: 'center' }} />
      </View>
      <Text style={s.muted}>%</Text>
    </View>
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
  // Opened: the countdown from the item's rule starts (#48). The saved batch is fresher than the one passed in.
  const now = save.data && save.data.id === item?.id ? save.data : item;
  const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const openedSub = !now?.opened_on ? t('stock.openedHint')
    : now.opened_use_by ? t('stock.openedUseBy', { opened: day(now.opened_on), date: day(now.opened_use_by) })
    : t('stock.openedNoRule', { opened: day(now.opened_on) });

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
              <PercentInput value={d.other} onChange={(v) => edit({ other: v })} onSubmit={saveOther} />
              <FillBar percent={d.fill} width={80} />
            </View>
          </View>
          <Check label={t('stock.opened')} value={!!now?.opened_on} sub={openedSub}
            onChange={(v) => save.mutate({ opened_on: v ? new Date().toISOString().slice(0, 10) : null })} />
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

/** The item icon with its fill level behind it, as in places. */
export function FillIcon({ item, size = 40 }: { item: StockItem; size?: number }) {
  const own = accents[item.colour ?? categoryColour(item.category)];
  return (
    <View style={{ width: size, height: size, borderRadius: radii.button, borderWidth: 1.5, borderColor: own, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      <FillBehind percent={item.fill_percent} colour={own} />
      <Icon name={itemIcon(item.icon, item.product_name, item.category)} size={Math.round(size * 0.55)} color={own} />
    </View>
  );
}

/**
 * The same thing open more than once (two open paprika jars, in one place or two), with Merge:
 * the emptiest is poured into the fullest, what doesn't fit stays.
 */
export function OpenTwice({ groups, title = true }: { groups: StockItem[][]; title?: boolean }) {
  const { t } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const merge = useMutation({
    mutationFn: (g: StockItem[]) => api.mergeStock(g[g.length - 1].id, g[0].id),
    onSuccess: () => qc.invalidateQueries(),
  });
  if (groups.length === 0) return null;
  return (
    <View style={{ gap: 8 }}>
      {title && <SectionTitle>{t('stock.openTwice')}</SectionTitle>}
      {groups.map((g) => {
        const fullest = g[g.length - 1];
        return (
          <View key={g.map((i) => i.id).join('-')} style={[s.row, { borderTopWidth: 1, borderColor: dark.line, paddingVertical: 10 }]}>
            <Pressable onPress={() => nav.go({ name: 'item', id: fullest.product_id })} style={[s.row, { flex: 1 }]} accessibilityRole="button">
              <FillIcon item={fullest} />
              <View style={{ flex: 1 }}>
                <Text style={s.text} numberOfLines={1}>{t('stock.openCount', { name: fullest.product_name, count: g.length })}</Text>
                <Text style={s.muted} numberOfLines={2}>{g.map((i) => `${i.place_name} ${i.fill_percent} %`).join(' · ')}</Text>
              </View>
            </Pressable>
            <Button small kind="light" label={t('stock.merge')} disabled={merge.isPending} onPress={() => merge.mutate(g)} />
          </View>
        );
      })}
      <Text style={s.muted}>{t('stock.mergeHint')}</Text>
    </View>
  );
}

/** A batch of more than one, opened up: each package on its own line, the open one with its fill level. */
export function BatchPackages({ item, onPress }: { item: StockItem; onPress?: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const count = item.unit === 'pcs' ? Math.ceil(item.quantity) : 0;
  if (count < 2) return null;
  const size = packSize(item);
  return (
    <View style={{ paddingLeft: 20, paddingBottom: 8 }}>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={6}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Text style={{ fontSize: 13, color: accents.mint, fontWeight: '600' }}>{`${t('stock.packages')} (${count})`}</Text>
        <Glyph name={open ? 'up' : 'down'} size={16} color={accents.mint} />
      </Pressable>
      {open && Array.from({ length: Math.min(count, 24) }, (_, n) => {
        const opened = n === 0 && item.fill_percent !== null;
        return (
          <Pressable key={n} onPress={onPress} style={[s.row, { paddingVertical: 6 }]} accessibilityRole="button">
            <Text style={{ width: 22, color: dark.faint, fontSize: 13 }}>{n + 1}</Text>
            <Text style={{ flex: 1, fontSize: 14 }}>{[opened ? t('stock.packageOpen') : t('stock.packageFull'), size].filter(Boolean).join(' · ')}</Text>
            {opened ? <FillBar percent={item.fill_percent} /> : <FillBar percent={100} />}
          </Pressable>
        );
      })}
    </View>
  );
}

/** Optional fill level when adding (stock-taking a shelf with half-empty jars): quick steps or a typed percent. */
export function FillPicker({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const { t } = useTranslation();
  const [other, setOther] = useState(value != null && !fillSteps.includes(value as never) ? String(value) : '');
  const typed = (v: string) => {
    setOther(v);
    const n = Math.round(Number(v.replace(',', '.').replace('%', '')));
    if (!v.trim()) onChange(null);
    else if (Number.isFinite(n)) { const f = Math.min(100, Math.max(1, n)); onChange(f === 100 ? null : f); }
  };
  return (
    <View style={{ gap: 8 }}>
      <Choice label={t('stock.fillAdd')} value={!other && fillSteps.includes(value as never) ? (value as (typeof fillSteps)[number]) : (-1 as never)}
        onChange={(v) => { setOther(''); onChange(v); }} options={fillSteps.map((v) => [v, v === null ? t('stock.full') : `${v} %`])} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <PercentInput value={other} onChange={typed} />
      </View>
    </View>
  );
}
