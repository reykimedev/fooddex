import { dueScore } from '../due.ts';
import { openedUseBy, useBy } from '../opened.ts';
import { REMINDER_KINDS, type ReminderKind, type ReminderSettings } from '../reminders.ts';
import type { ReminderRow, Tables } from './rows.ts';

/**
 * Reminders on the phone (#260): the same answers as backend/fooddex/reminders.py, worked out from the
 * phone's copy, so notifications come without the server. The member's switches and dismissals are synced
 * rows; which reminders this phone has shown already is the phone's own (`ShownState`).
 */

const DAY = 864e5;

/** Something worth a reminder, before the member's switches and dismissals. Details name rows by uid. */
export type Reason = { key: string; kind: ReminderKind; title: string; detail: Record<string, unknown> };

/** A local calendar day as YYYY-MM-DD (the phone's time zone, as the server uses the household's). */
export const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const daysBetween = (from: string, to: string) => Math.round((dayMs(to) - dayMs(from)) / DAY);
const addDays = (day: string, n: number) => new Date(dayMs(day) + n * DAY).toISOString().slice(0, 10);

/** The member's switches; everything on when they never changed them (as reminders.settings_of). */
export function settingsOf(t: Tables, me: number | null | undefined): ReminderSettings & { uid: string | null; last_digest_at: string | null } {
  const row = me == null ? undefined : Object.values(t.reminder_settings).find((r) => r.user_id === me);
  return {
    uid: row?.uid ?? null,
    kinds: REMINDER_KINDS.filter((k) => (row ? row.kinds.includes(k) : true)),
    expiring_days: row?.expiring_days ?? 2,
    quiet_from: row?.quiet_from ?? null,
    quiet_until: row?.quiet_until ?? null,
    digest_at: row?.digest_at ?? null,
    last_digest_at: row?.last_digest_at ?? null,
  };
}

const rank = (k: string) => {
  const i = (REMINDER_KINDS as readonly string[]).indexOf(k);
  return i < 0 ? 99 : i;
};

/** Everything in the household worth a reminder right now, most pressing first (as reminders.reasons). */
export function reasons(t: Tables, now: Date, expiringDays: number): Reason[] {
  const out: Reason[] = [];
  const today = localDay(now);
  const soon = addDays(today, expiringDays);
  const open = Object.values(t.entries).filter((e) => !e.done);

  const batches = Object.values(t.stock)
    .filter((b) => b.quantity > 0 && b.expires_on && b.expires_on <= soon)
    .sort((a, b) => a.expires_on!.localeCompare(b.expires_on!) || (a.id ?? 1e12) - (b.id ?? 1e12));
  for (const b of batches) {
    const p = t.products[b.product_uid];
    if (!p) continue;
    const days = daysBetween(today, b.expires_on!);
    const kind = days < 0 ? 'expired' : 'expiring';
    const rule = p.opened_days ?? (p.type_uid ? t.types[p.type_uid]?.opened_days : null) ?? null;
    const until = useBy(b.expires_on, openedUseBy(b.opened_on, rule));
    out.push({
      key: `${kind}:stock:${b.uid}:${b.expires_on}`,
      kind,
      title: p.name,
      detail: {
        product_uid: p.uid,
        place: t.places[b.place_uid]?.name ?? '',
        days_left: days,
        expires_on: b.expires_on,
        due: dueScore({ days_left: until ? daysBetween(today, until) : null, opened_on: b.opened_on, fill_percent: b.fill_percent, quantity: b.quantity }),
      },
    });
  }

  const totals = new Map<string, number>();
  for (const s of Object.values(t.stock)) totals.set(s.product_uid, (totals.get(s.product_uid) ?? 0) + s.quantity);
  const typeTotal = (typeUid: string) =>
    Object.values(t.products).filter((p) => p.type_uid === typeUid).reduce((n, p) => n + (totals.get(p.uid) ?? 0), 0);
  const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  // Out: the last one was used (its row stays at 0), or a restock rule with nothing left.
  for (const p of Object.values(t.products).sort(byName)) {
    const has = totals.get(p.uid) ?? 0;
    if (!totals.has(p.uid) && !(p.min_stock > 0)) continue;
    const type = p.type_uid ? t.types[p.type_uid] : undefined;
    const onList = open.some((e) => e.product_uid === p.uid || (!!type && e.type_uid === type.uid));
    const common = { product_uid: p.uid, have: has, min: p.min_stock, on_list: onList };
    if (has <= 0) {
      // Several products of one item ("Milk") with none left: one reminder for the item when it has a rule.
      if (type && (type.min_stock > 0 || typeTotal(type.uid) > 0)) continue;
      out.push({ key: `out:product:${p.uid}`, kind: 'out', title: p.name, detail: common });
    } else if (p.min_stock > 0 && has <= p.min_stock) {
      out.push({ key: `low:product:${p.uid}`, kind: 'low', title: p.name, detail: common });
    }
  }
  for (const ty of Object.values(t.types)) {
    if (!(ty.min_stock > 0) || ty.hidden) continue;
    const has = typeTotal(ty.uid);
    if (has > ty.min_stock) continue;
    const kind = has <= 0 ? 'out' : 'low';
    out.push({
      key: `${kind}:type:${ty.uid}`,
      kind,
      title: ty.name_de,
      detail: { type_uid: ty.uid, name_en: ty.name_en, have: has, min: ty.min_stock, on_list: open.some((e) => e.type_uid === ty.uid) },
    });
  }

  const places = Object.values(t.places)
    .filter((pl) => pl.check_every_days != null)
    .sort((a, b) => a.position - b.position || (a.id ?? 1e12) - (b.id ?? 1e12));
  for (const pl of places) {
    const last = pl.last_checked_at ? Date.parse(pl.last_checked_at) : null;
    if (last != null && now.getTime() - last < (pl.check_every_days ?? 0) * DAY) continue;
    out.push({
      key: checkKey(pl.uid, pl.last_checked_at),
      kind: 'check',
      title: pl.name,
      detail: { place_uid: pl.uid, every_days: pl.check_every_days },
    });
  }
  return out.map((r, i) => [r, i] as const).sort((a, b) => rank(a[0].kind) - rank(b[0].kind) || a[1] - b[1]).map(([r]) => r);
}

/** As reminders.check_key: the day (UTC) of the last check, so the phone and the server name it alike. */
export const checkKey = (placeUid: string, lastCheckedAt: string | null) =>
  `check:place:${placeUid}:${lastCheckedAt ? new Date(Date.parse(lastCheckedAt)).toISOString().slice(0, 10) : 'never'}`;

/** The member's row for a key, while its reason lasts (a resolved one no longer counts). */
const rowOf = (t: Tables, me: number, key: string): ReminderRow | undefined =>
  Object.values(t.reminders).find((r) => r.user_id === me && r.key === key && !r.resolved_at);

export type OpenReminder = Reason & { row: ReminderRow | undefined };

/** The member's open reminders: switched on and not put away, most pressing first (as reminders.open_reminders). */
export function openReminders(t: Tables, me: number | null | undefined, now: Date): OpenReminder[] {
  const cfg = settingsOf(t, me);
  return reasons(t, now, cfg.expiring_days)
    .filter((r) => cfg.kinds.includes(r.kind))
    .map((r) => ({ ...r, row: me == null ? undefined : rowOf(t, me, r.key) }))
    .filter((r) => !r.row?.dismissed_at)
    .map((r, i) => [r, i] as const)
    .sort(([a, i], [b, j]) =>
      rank(a.kind) - rank(b.kind)
      || Number(b.detail.due ?? 0) - Number(a.detail.due ?? 0)
      || String(a.detail.expires_on ?? '').localeCompare(String(b.detail.expires_on ?? ''))
      || a.title.toLowerCase().localeCompare(b.title.toLowerCase())
      || i - j)
    .map(([r]) => r);
}

const minutes = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
};

/** Inside the member's quiet hours (local time); 22:00-07:00 spans midnight (as reminders.quiet). */
export function quiet(cfg: Pick<ReminderSettings, 'quiet_from' | 'quiet_until'>, now: Date): boolean {
  if (!cfg.quiet_from || !cfg.quiet_until) return false;
  const t = now.getHours() * 60 + now.getMinutes();
  const start = minutes(cfg.quiet_from);
  const end = minutes(cfg.quiet_until);
  if (start === end) return false;
  return start < end ? start <= t && t < end : t >= start || t < end;
}

/** What this phone has shown: the reminders' keys, and when the last daily summary came. */
export type ShownState = { shown: string[]; last_digest: string | null };

/**
 * What the phone should show now, and what it has shown after (as reminders.notify). Nothing in quiet
 * hours: it waits until they end. `shown` null is a first run: what another phone or an older app already
 * showed (the rows' notified_at) counts as shown, so an update doesn't repeat them.
 */
export function notifyFrom<R extends OpenReminder>(
  open: R[],
  cfg: ReminderSettings & { last_digest_at?: string | null },
  state: ShownState | null,
  now: Date,
): { reminders: R[]; digest: { counts: Record<string, number>; total: number; top: R[] } | null; state: ShownState } {
  const shown = new Set(state ? state.shown : open.filter((r) => r.row?.notified_at).map((r) => r.key));
  // Keys whose reason is gone are forgotten: when it comes back (out of milk again), it is new.
  const keys = new Set(open.map((r) => r.key));
  const kept = () => [...shown].filter((k) => keys.has(k));
  let lastDigest = state ? state.last_digest : (cfg.last_digest_at ?? null);
  const none = { reminders: [] as R[], digest: null };
  if (quiet(cfg, now)) return { ...none, state: { shown: kept(), last_digest: lastDigest } };
  if (cfg.digest_at) {
    const slot = new Date(now);
    slot.setHours(Math.floor(minutes(cfg.digest_at) / 60), minutes(cfg.digest_at) % 60, 0, 0);
    const last = lastDigest ? Date.parse(lastDigest) : null;
    if (now < slot || (last != null && last >= slot.getTime()) || !open.length) {
      return { ...none, state: { shown: kept(), last_digest: lastDigest } };
    }
    lastDigest = now.toISOString();
    for (const r of open) shown.add(r.key);
    const counts = Object.fromEntries(REMINDER_KINDS.map((k) => [k, open.filter((r) => r.kind === k).length]));
    return { reminders: [], digest: { counts, total: open.length, top: open.slice(0, 5) }, state: { shown: kept(), last_digest: lastDigest } };
  }
  const fresh = open.filter((r) => !shown.has(r.key));
  for (const r of fresh) shown.add(r.key);
  return { reminders: fresh, digest: null, state: { shown: kept(), last_digest: lastDigest } };
}
