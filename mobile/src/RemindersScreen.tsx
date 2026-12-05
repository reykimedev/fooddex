import { accents, dark, REMINDER_KINDS, reminderText, type Reminder, type ReminderKind, type ReminderSettings } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { api } from './api';
import { useNav } from './nav';
import {
  notificationsSupported, notifyPermission, openNotificationSettings, sendTestNotification, turnOnNotifications, type NotifyPermission,
} from './notify';
import { BackHeader, Button, Card, Check, Empty, Field, Glyph, Note, s, Segmented, SectionTitle, Text } from './ui';

const colour: Record<ReminderKind, string> = {
  expired: accents.rose, expiring: accents.butter, out: accents.rose, low: accents.butter, check: accents.sky,
};
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Reminders (#47): what needs you now, notifications on this phone, and the switches. */
export function RemindersScreen() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const nav = useNav();
  const q = useQuery({ queryKey: ['reminders'], queryFn: api.reminders });
  const done = () => qc.invalidateQueries({ queryKey: ['reminders'] });
  const dismiss = useMutation({ mutationFn: api.dismissReminder, onSettled: done });
  const dismissAll = useMutation({ mutationFn: api.dismissAllReminders, onSettled: done });

  const open = (r: Reminder) => {
    if (r.detail.place_id) nav.go({ name: 'check', placeId: r.detail.place_id });
    else if (r.detail.product_id) nav.go({ name: 'item', id: r.detail.product_id });
    else if (r.detail.type_id) nav.go({ name: 'type', id: r.detail.type_id });
  };
  const rows = q.data?.reminders ?? [];

  return (
    <View style={s.screen}>
      <BackHeader kicker="Homie" title={t('reminders.title')} />
      <ScrollView contentContainerStyle={s.content}>
        <SectionTitle action={rows.length > 1 ? t('reminders.dismissAll') : undefined} onAction={() => dismissAll.mutate()}>{t('reminders.now')}</SectionTitle>
        {q.data && !rows.length && <Empty>{t('reminders.nothing')}</Empty>}
        {rows.length > 0 && (
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            {rows.map((r, n) => {
              const text = reminderText(r, (k, o) => t(k, { ...o }), i18n.language);
              return (
                <View key={r.key ?? r.id} style={[s.row, { minHeight: 60, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
                  <Pressable onPress={() => open(r)} accessibilityRole="button" style={[s.row, { flex: 1 }]}>
                    <Glyph name="alert" size={20} color={colour[r.kind]} />
                    <View style={{ flex: 1, paddingVertical: 8 }}>
                      <Text style={s.text}>{text.title}</Text>
                      <Text style={s.muted}>{text.body}</Text>
                    </View>
                  </Pressable>
                  <Pressable onPress={() => dismiss.mutate(r)} accessibilityRole="button" accessibilityLabel={t('reminders.dismiss')} hitSlop={8}
                    style={{ width: 40, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                    <Glyph name="close" size={18} color={dark.muted} />
                  </Pressable>
                </View>
              );
            })}
          </Card>
        )}

        <DeviceCard />
        {q.data && <SettingsCards settings={q.data.settings} onSaved={done} />}
      </ScrollView>
    </View>
  );
}

function DeviceCard() {
  const { t } = useTranslation();
  const [perm, setPerm] = useState<NotifyPermission | null>(null);
  useEffect(() => { void notifyPermission().then(setPerm); }, []);
  if (!notificationsSupported) return <Note>{t('reminders.webNote')}</Note>;
  return (
    <>
      <SectionTitle>{t('reminders.device')}</SectionTitle>
      <Card>
        <Text style={s.muted}>{t(perm === 'on' ? 'reminders.deviceOn' : perm === 'blocked' ? 'reminders.deviceBlocked' : 'reminders.deviceOff')}</Text>
        {perm === 'off' && <Button label={t('reminders.turnOn')} icon="alert" onPress={() => void turnOnNotifications().then(setPerm)} />}
        {perm === 'blocked' && <Button kind="outline" label={t('reminders.openSettings')} onPress={openNotificationSettings} />}
        {perm === 'on' && (
          <Button kind="quiet" small label={t('reminders.test')} onPress={() => void sendTestNotification()} />
        )}
      </Card>
    </>
  );
}

function SettingsCards({ settings, onSaved }: { settings: ReminderSettings; onSaved: () => void }) {
  const { t } = useTranslation();
  const save = useMutation({ mutationFn: api.setReminderSettings, onSuccess: onSaved });
  const [digest, setDigest] = useState(settings.digest_at ?? '08:00');
  const [from, setFrom] = useState(settings.quiet_from ?? '21:00');
  const [until, setUntil] = useState(settings.quiet_until ?? '07:30');
  const quietOn = !!settings.quiet_from && !!settings.quiet_until;
  const kindOn = (k: ReminderKind) => settings.kinds.includes(k);
  const toggle = (k: ReminderKind) =>
    save.mutate({ kinds: kindOn(k) ? settings.kinds.filter((x) => x !== k) : [...settings.kinds, k] });
  // A time is saved once it is a whole HH:MM.
  const time = (v: string, set: (v: string) => void, field: 'digest_at' | 'quiet_from' | 'quiet_until', on: boolean) => {
    set(v);
    if (on && HM.test(v) && v !== settings[field]) save.mutate({ [field]: v });
  };

  return (
    <>
      <SectionTitle>{t('reminders.about')}</SectionTitle>
      <Card style={{ gap: 0 }}>
        {REMINDER_KINDS.map((k) => (
          <Check key={k} label={t(`reminders.kind.${k}`)} sub={t(`reminders.kind.${k}Sub`)} value={kindOn(k)} onChange={() => toggle(k)} />
        ))}
      </Card>
      {kindOn('expiring') && (
        <Card>
          <Text style={s.text}>{t('reminders.soonDays')}</Text>
          <Segmented value={settings.expiring_days} onChange={(d) => save.mutate({ expiring_days: d })}
            options={[[1, '1'], [2, '2'], [3, '3'], [5, '5'], [7, '7']]} />
        </Card>
      )}

      <SectionTitle>{t('reminders.how')}</SectionTitle>
      <Card>
        <Segmented value={settings.digest_at ? 'daily' : 'each'}
          onChange={(m) => save.mutate({ digest_at: m === 'daily' ? (HM.test(digest) ? digest : '08:00') : null })}
          options={[['each', t('reminders.each')], ['daily', t('reminders.daily')]]} />
        {!!settings.digest_at && (
          <Field label={t('reminders.digestAt')} value={digest} hint={t('reminders.timeHint')} keyboard="numeric"
            onChange={(v) => time(v, setDigest, 'digest_at', true)} />
        )}
      </Card>
      <Card>
        <Check label={t('reminders.quiet')} sub={t('reminders.quietSub')} value={quietOn}
          onChange={(on) => save.mutate(on ? { quiet_from: HM.test(from) ? from : '21:00', quiet_until: HM.test(until) ? until : '07:30' } : { quiet_from: null, quiet_until: null })} />
        {quietOn && (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><Field label={t('reminders.from')} value={from} keyboard="numeric" onChange={(v) => time(v, setFrom, 'quiet_from', true)} /></View>
            <View style={{ flex: 1 }}><Field label={t('reminders.until')} value={until} keyboard="numeric" onChange={(v) => time(v, setUntil, 'quiet_until', true)} /></View>
          </View>
        )}
      </Card>
    </>
  );
}
