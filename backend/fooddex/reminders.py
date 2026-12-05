"""Reminders (#47): what each member should hear about, and when their phone should say it.

Five kinds, each one switch: `out` (none left: "You're out of Red Bull"), `low` (at or under the
minimum stock), `expiring` (best-before within a few days), `expired` (best-before passed, still in
stock) and `check` (a place's stock check is due).

A job on the job worker (fooddex.jobs) looks every 15 minutes and keeps one row per member and thing:
new reasons make a reminder, gone reasons resolve it, and a reason that comes back opens it again.
The Android app asks `/api/reminders/notify` from time to time (also in the background) and shows what
it gets as device notifications: each new one as it comes, or one summary a day. Quiet hours hold them
back. Texts are made in the app, in the member's language, from `kind`, `title` and `detail`.
"""

from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from fooddex import due, services
from fooddex.config import Settings
from fooddex.db import HOUSEHOLD
from fooddex.jobs import job
from fooddex.models import ItemType, ListEntry, Place, Product, Reminder, ReminderSettings, StockItem, User

KINDS = ("expired", "expiring", "out", "low", "check")
# Resolved reminders are kept this long, then deleted.
KEEP = timedelta(days=30)


@dataclass
class Reason:
    key: str
    kind: str
    title: str
    detail: dict = field(default_factory=dict)


def settings_of(s: Session, user_id: int) -> ReminderSettings:
    """The member's settings; everything on when they never changed them."""
    row = s.get(ReminderSettings, user_id)
    if row is None:
        row = ReminderSettings(user_id=user_id, kinds=list(KINDS), expiring_days=2)
        s.add(row)
        s.flush()
    return row


def _local_today(now: datetime, tz: ZoneInfo) -> date:
    return now.astimezone(tz).date()


def _hm(v: str) -> time:
    h, m = v.split(":")
    return time(int(h), int(m))


def quiet(cfg: ReminderSettings, now: datetime, tz: ZoneInfo) -> bool:
    """Inside the member's quiet hours (local time). 22:00-07:00 spans midnight."""
    if not cfg.quiet_from or not cfg.quiet_until:
        return False
    t = now.astimezone(tz).time()
    start, end = _hm(cfg.quiet_from), _hm(cfg.quiet_until)
    if start == end:
        return False
    return start <= t < end if start < end else t >= start or t < end


def check_key(place_uid: str, last: datetime | None) -> str:
    """The day (UTC) of the last check names it, so the phones work out the same key (core sync/reminding.ts)."""
    return f"check:place:{place_uid}:{last.astimezone(UTC).date().isoformat() if last else 'never'}"


def reasons(s: Session, now: datetime, tz: ZoneInfo, expiring_days: int) -> list[Reason]:
    """Everything in the household worth a reminder right now, most pressing first."""
    out: list[Reason] = []
    today = _local_today(now, tz)
    soon = today + timedelta(days=expiring_days)
    batches = s.scalars(
        select(StockItem)
        .where(StockItem.quantity > 0, StockItem.expires_on.is_not(None), StockItem.expires_on <= soon)
        .order_by(StockItem.expires_on, StockItem.id)
    )
    for b in batches:
        assert b.expires_on is not None
        days = (b.expires_on - today).days
        kind = "expired" if days < 0 else "expiring"
        out.append(
            Reason(
                f"{kind}:stock:{b.uid}:{b.expires_on.isoformat()}",
                kind,
                b.product.name,
                {
                    "product_id": b.product_id,
                    "place": b.place.name,
                    "days_left": days,
                    "expires_on": b.expires_on.isoformat(),
                    # What to use first among them (fooddex.due): an opened one before a closed one.
                    "due": due.score(b, today),
                },
            )
        )

    totals = dict(
        s.execute(select(StockItem.product_id, func.sum(StockItem.quantity)).group_by(StockItem.product_id)).all()
    )
    # Out: the last one was used (its row stays at 0), or a restock rule with nothing left.
    for p in s.scalars(select(Product).order_by(Product.name)):
        has = float(totals.get(p.id) or 0)
        tracked = p.id in totals or p.min_stock > 0
        if not tracked:
            continue
        common = {"product_id": p.id, "have": has, "min": p.min_stock, "on_list": services.on_list(s, p)}
        if has <= 0:
            # Several products of one item ("Milk") with none left: one reminder for the item when it has a rule.
            # Out of UHT milk with whole milk at home is not out of milk either.
            if p.type is not None and (p.type.min_stock > 0 or services.type_in_stock(s, p.type.id) > 0):
                continue
            out.append(Reason(f"out:product:{p.uid}", "out", p.name, common))
        elif p.min_stock > 0 and has <= p.min_stock:
            out.append(Reason(f"low:product:{p.uid}", "low", p.name, common))
    for t in s.scalars(select(ItemType).where(ItemType.min_stock > 0, ItemType.hidden.is_(False))):
        has = services.type_in_stock(s, t.id)
        if has > t.min_stock:
            continue
        on_list = (
            s.scalar(
                select(func.count()).select_from(ListEntry).where(ListEntry.done.is_(False), ListEntry.type_id == t.id)
            )
            or 0
        ) > 0
        kind = "out" if has <= 0 else "low"
        out.append(
            Reason(
                f"{kind}:type:{t.uid}",
                kind,
                t.name_de,
                {"type_id": t.id, "name_en": t.name_en, "have": has, "min": t.min_stock, "on_list": on_list},
            )
        )

    for pl in s.scalars(select(Place).where(Place.check_every_days.is_not(None)).order_by(Place.position, Place.id)):
        last = pl.last_checked_at
        if last is not None and last.tzinfo is None:
            last = last.replace(tzinfo=UTC)
        if last is None or now - last >= timedelta(days=pl.check_every_days or 0):
            out.append(
                Reason(
                    check_key(pl.uid, last),
                    "check",
                    pl.name,
                    {"place_id": pl.id, "every_days": pl.check_every_days},
                )
            )
    rank = {k: i for i, k in enumerate(KINDS)}
    return sorted(out, key=lambda r: rank[r.kind])  # stable: soonest date first within a kind


def refresh(s: Session, user_id: int, now: datetime, tz: ZoneInfo) -> None:
    """Brings the member's reminders in line with the household: new, gone and back again."""
    cfg = settings_of(s, user_id)
    wanted = {r.key: r for r in reasons(s, now, tz, cfg.expiring_days) if r.kind in cfg.kinds}
    rows = {r.key: r for r in s.scalars(select(Reminder).where(Reminder.user_id == user_id))}
    for key, r in wanted.items():
        row = rows.get(key)
        if row is None:
            s.add(Reminder(user_id=user_id, key=key, kind=r.kind, title=r.title, detail=r.detail, created_at=now))
            continue
        if row.resolved_at is not None:
            # The reason is back (out of milk again): a new reminder.
            row.created_at, row.resolved_at, row.notified_at, row.dismissed_at = now, None, None, None
        row.title, row.detail = r.title, r.detail
    for key, row in rows.items():
        if key not in wanted and row.resolved_at is None:
            row.resolved_at = now
    s.flush()


def open_reminders(s: Session, user_id: int) -> list[Reminder]:
    rank = {k: i for i, k in enumerate(KINDS)}
    rows = s.scalars(
        select(Reminder).where(
            Reminder.user_id == user_id, Reminder.resolved_at.is_(None), Reminder.dismissed_at.is_(None)
        )
    )
    return sorted(
        rows,
        key=lambda r: (
            rank.get(r.kind, 99),
            -(r.detail.get("due") or 0),
            r.detail.get("expires_on") or "",
            r.title.lower(),
        ),
    )


def _aware(d: datetime | None) -> datetime | None:
    return d.replace(tzinfo=UTC) if d is not None and d.tzinfo is None else d


def notify(s: Session, user_id: int, now: datetime, tz: ZoneInfo) -> dict:
    """What a phone should show now, marked as shown. Nothing in quiet hours (it waits until they end).

    Each mode: every open reminder not shown yet. Digest mode: once a day after `digest_at`, one summary
    of everything open; single reminders are not sent.
    """
    refresh(s, user_id, now, tz)
    cfg = settings_of(s, user_id)
    if quiet(cfg, now, tz):
        return {"reminders": [], "digest": None}
    rows = open_reminders(s, user_id)
    if cfg.digest_at:
        local = now.astimezone(tz)
        slot = datetime.combine(local.date(), _hm(cfg.digest_at), tz)
        last = _aware(cfg.last_digest_at)
        if local < slot or (last is not None and last >= slot) or not rows:
            return {"reminders": [], "digest": None}
        cfg.last_digest_at = now
        for r in rows:
            r.notified_at = r.notified_at or now
        counts = {k: sum(1 for r in rows if r.kind == k) for k in KINDS}
        digest = {"counts": counts, "total": len(rows), "top": [serialize(r) for r in rows[:5]]}
        return {"reminders": [], "digest": digest}
    new = [r for r in rows if r.notified_at is None]
    for r in new:
        r.notified_at = now
    return {"reminders": [serialize(r) for r in new], "digest": None}


def dismiss(s: Session, user_id: int, reason: Reason, now: datetime, uid: str | None = None) -> Reminder:
    """Put one away by its key (a phone works its reminders out itself and may know one the job hasn't made yet).

    A resolved one is open again first: the phone saw its reason back before the job did.
    """
    row = s.scalar(select(Reminder).where(Reminder.user_id == user_id, Reminder.key == reason.key))
    if row is None:
        row = Reminder(user_id=user_id, key=reason.key, kind=reason.kind, title=reason.title, detail=reason.detail)
        row.created_at = now
        if uid:
            row.uid = uid
        s.add(row)
    elif row.resolved_at is not None:
        row.created_at, row.resolved_at, row.notified_at, row.dismissed_at = now, None, None, None
    row.dismissed_at = row.dismissed_at or now
    s.flush()
    return row


def change_settings(cfg: ReminderSettings, fields: dict, now: datetime) -> None:
    """Change the switches; fields left out stay. Quiet hours and the digest time take None to turn off."""
    if "kinds" in fields and fields["kinds"] is not None:
        cfg.kinds = [k for k in KINDS if k in fields["kinds"]]
    if fields.get("expiring_days") is not None:
        cfg.expiring_days = fields["expiring_days"]
    for f in ("quiet_from", "quiet_until", "digest_at"):
        if f in fields:
            setattr(cfg, f, fields[f])
    if "digest_at" in fields:
        # The first summary comes at the next digest time, not at once.
        cfg.last_digest_at = now


def serialize(r: Reminder) -> dict:
    return {
        "id": r.id,
        "key": r.key,
        "kind": r.kind,
        "title": r.title,
        "detail": r.detail,
        "created_at": r.created_at.isoformat(),
        "notified": r.notified_at is not None,
    }


def serialize_settings(cfg: ReminderSettings) -> dict:
    return {
        "kinds": [k for k in KINDS if k in cfg.kinds],
        "expiring_days": cfg.expiring_days,
        "quiet_from": cfg.quiet_from,
        "quiet_until": cfg.quiet_until,
        "digest_at": cfg.digest_at,
    }


@job("reminders", every=timedelta(minutes=15))
def make_reminders(s: Session, now: datetime) -> None:
    """Every member's reminders, kept fresh; old put-away and resolved ones go."""
    tz = ZoneInfo(Settings().timezone)
    # Each member sees only their own household's stock: scope the session to it while refreshing.
    try:
        for uid, hid in s.execute(select(User.id, User.household_id)).all():
            s.info[HOUSEHOLD] = hid
            refresh(s, uid, now, tz)
    finally:
        s.info.pop(HOUSEHOLD, None)
    s.execute(delete(Reminder).where(Reminder.resolved_at.is_not(None), Reminder.resolved_at < now - KEEP))
