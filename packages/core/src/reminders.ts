import { z } from 'zod';

/**
 * Reminders (backend/fooddex/reminders.py): out of it, running low, use soon, gone off, a check due.
 * The server keeps them per member; the Android app works them out from its copy (sync/reminding.ts) and
 * shows them as device notifications.
 */
export const REMINDER_KINDS = ['expired', 'expiring', 'out', 'low', 'check'] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

export const Reminder = z.object({
  id: z.number(),
  /** What it is about ("out:product:<uid>"); names it on the phone, which works reminders out itself (#260). */
  key: z.string().optional(),
  kind: z.enum(REMINDER_KINDS),
  /** The product's, item's (German name) or place's name. */
  title: z.string(),
  detail: z.looseObject({
    product_id: z.number().optional(),
    type_id: z.number().optional(),
    place_id: z.number().optional(),
    name_en: z.string().optional(),
    place: z.string().optional(),
    days_left: z.number().optional(),
    have: z.number().optional(),
    min: z.number().optional(),
    on_list: z.boolean().optional(),
    every_days: z.number().optional(),
  }),
  created_at: z.string(),
  notified: z.boolean(),
});
export type Reminder = z.infer<typeof Reminder>;

/** One member's switches. Times are local "HH:MM"; null turns quiet hours or the daily summary off. */
export const ReminderSettings = z.object({
  kinds: z.array(z.enum(REMINDER_KINDS)),
  expiring_days: z.number(),
  quiet_from: z.string().nullable(),
  quiet_until: z.string().nullable(),
  digest_at: z.string().nullable(),
});
export type ReminderSettings = z.infer<typeof ReminderSettings>;

export const ReminderDigest = z.object({
  counts: z.record(z.string(), z.number()),
  total: z.number(),
  top: z.array(Reminder),
});

/** What a phone should show now: single reminders, or once a day the summary. */
export const NotifyResult = z.object({ reminders: z.array(Reminder), digest: ReminderDigest.nullable() });
export type NotifyResult = z.infer<typeof NotifyResult>;

type T = (key: string, opts?: Record<string, unknown>) => string;

/** The thing's name in the member's language (items have a German and an English name). */
export function reminderName(r: Reminder, lang: string): string {
  return lang.startsWith('en') && r.detail.name_en ? r.detail.name_en : r.title;
}

/** One reminder as a notification (or a row): "You're out of Red Bull", "On the list already". */
export function reminderText(r: Reminder, t: T, lang: string): { title: string; body: string } {
  const name = reminderName(r, lang);
  const d = r.detail;
  switch (r.kind) {
    case 'out':
      return { title: t('reminders.outTitle', { name }), body: t(d.on_list ? 'reminders.onList' : 'reminders.outBody') };
    case 'low':
      return { title: t('reminders.lowTitle', { name }), body: t(d.on_list ? 'reminders.onList' : 'reminders.lowBody', { have: d.have ?? 0, min: d.min ?? 0 }) };
    case 'expiring': {
      const days = d.days_left ?? 0;
      const when = days <= 0 ? t('reminders.today') : days === 1 ? t('reminders.tomorrow') : t('reminders.inDays', { count: days });
      return { title: t('reminders.expiringTitle', { name }), body: t('reminders.expiringBody', { when, place: d.place ?? '' }) };
    }
    case 'expired':
      return { title: t('reminders.expiredTitle', { name }), body: t('reminders.expiredBody', { place: d.place ?? '' }) };
    case 'check':
      return { title: t('reminders.checkTitle', { name }), body: t('reminders.checkBody', { count: d.every_days ?? 0 }) };
  }
}

/** More than this many new at once become one notification, so a first run doesn't flood the phone. */
export const GROUP_OVER = 3;

/** The notifications to show for one answer from the server. */
export function notificationsFor(res: NotifyResult, t: T, lang: string): { title: string; body: string; reminderId?: number }[] {
  const names = (rs: Reminder[]) => rs.slice(0, 4).map((r) => reminderName(r, lang)).join(', ') + (rs.length > 4 ? ' …' : '');
  if (res.digest) {
    return [{ title: t('reminders.digestTitle', { count: res.digest.total }), body: names(res.digest.top) }];
  }
  if (res.reminders.length > GROUP_OVER) {
    return [{ title: t('reminders.groupTitle', { count: res.reminders.length }), body: names(res.reminders) }];
  }
  return res.reminders.map((r) => ({ ...reminderText(r, t, lang), reminderId: r.id }));
}
