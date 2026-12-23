"""Offline sync: the phones keep a copy of the household's data and send their changes later.

The server stays the source of truth. Three parts:

- Every write to a synced row stamps it with the next value of one household change counter (`rev`),
  and every delete leaves a tombstone. That happens here in a `before_flush` hook, so the normal API
  endpoints and the sync endpoints count changes the same way.
- Pull: the rows and tombstones changed after a phone's last `rev`.
- Push: named actions a phone queued offline (`entry.create`, `stock.use`, ...), applied in order with
  merge rules per action (see `fooddex.api.sync`). Each action id is applied once.

When two changes set the same field, the newer one wins, not the one that arrives last: each action carries
`at`, when it was made, from a hybrid clock on the phone (device time, never behind the newest server time
the phone has seen). Every write stamps the columns it changes (`Synced.stamps`), and an update leaves a
column alone whose stamp is newer than the action (`fresh`). Writes through the normal endpoints are stamped
with server time. A stamp more than SKEW_MS ahead of the server is cut back, so a phone whose clock runs
fast can't win every clash.
"""

from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import ColumnElement, delete, event, func, insert, inspect, or_, select, update
from sqlalchemy.orm import Session, object_session

from fooddex import categories, live
from fooddex.db import household_of
from fooddex.models import (
    Aisle,
    Brand,
    Category,
    ItemPlacement,
    ItemType,
    ListEntry,
    LoyaltyCard,
    Place,
    Price,
    Product,
    ProductHistory,
    ProductRating,
    Reminder,
    ReminderSettings,
    ShoppingList,
    StockItem,
    Store,
    StoreChain,
    StoreRule,
    SyncAction,
    SyncAlias,
    Synced,
    SyncState,
    SyncTombstone,
    User,
)

# The names the apps use for each synced table.
TABLES: dict[str, type[Synced]] = {
    "places": Place,
    "types": ItemType,
    "products": Product,
    "history": ProductHistory,
    "ratings": ProductRating,
    "prices": Price,
    "stock": StockItem,
    "lists": ShoppingList,
    "chains": StoreChain,
    "stores": Store,
    "aisles": Aisle,
    "placements": ItemPlacement,
    "entries": ListEntry,
    "categories": Category,
    "brands": Brand,
    "rules": StoreRule,
    "reminders": Reminder,
    "reminder_settings": ReminderSettings,
    "cards": LoyaltyCard,
}

# Rows only some members may see: each one's phones get those, and the rest as deleted (a card made private).
PRIVATE: dict[type[Synced], Callable[[int], ColumnElement[bool]]] = {
    LoyaltyCard: lambda me: or_(LoyaltyCard.user_id == me, LoyaltyCard.shared.is_(True)),
}
NAMES = {model: name for name, model in TABLES.items()}
_BY_TABLE = {model.__tablename__: model for model in TABLES.values()}  # type: ignore[attr-defined]

# Tombstones, action ids and merged uids are kept this long. A phone offline for longer reloads everything.
KEEP_DAYS = 90

_REV_KEY = "fooddex_sync_rev"
_AT_KEY = categories.FROM_PHONE

# How far ahead of the server a phone's stamp may be.
SKEW_MS = 60_000
# Columns that say nothing about the row's content.
_UNSTAMPED = {"id", "uid", "rev", "stamps", "household_id"}


# When a change was made


def now_ms() -> int:
    return int(datetime.now(UTC).timestamp() * 1000)


def clock() -> str:
    """Server time for the phones' clocks: they never stamp behind it."""
    return datetime.now(UTC).isoformat(timespec="milliseconds")


def stamp_ms(at: datetime) -> int:
    """An action's `at` in ms, cut back when it is too far ahead of the server."""
    if at.tzinfo is None:
        at = at.replace(tzinfo=UTC)
    return min(int(at.timestamp() * 1000), now_ms() + SKEW_MS)


def acting_at(session: Session, at: int | None) -> None:
    """Writes in this session are a phone's change made at `at` (None: now, on the server)."""
    if at is None:
        session.info.pop(_AT_KEY, None)
    else:
        session.info[_AT_KEY] = at


def _column(key: str) -> str:
    return key.removesuffix("_uid") + "_id" if key.endswith("_uid") else key


def stamp_of(obj: Synced, key: str) -> int | None:
    stamps = obj.stamps or {}
    return stamps.get(_column(key), stamps.get("*"))


def fresh(session: Session, obj: Synced, fields: dict) -> dict:
    """The fields an action may write: those not changed more recently than the action was made.

    A field changed at the same moment goes to the later arrival, as does every field of an action without
    a stamp (an app from before stamps).
    """
    at = session.info.get(_AT_KEY)
    if at is None:
        return fields
    return {k: v for k, v in fields.items() if (st := stamp_of(obj, k)) is None or st <= at}


def _stamp_columns(session: Session, o: Synced, new: bool) -> None:
    at = session.info.get(_AT_KEY)
    old = dict(o.stamps or {})
    if new:
        o.stamps = {**old, "*": at if at is not None else now_ms()}
        return
    state = inspect(o)
    changed = [
        a.key for a in state.mapper.column_attrs if a.key not in _UNSTAMPED and state.attrs[a.key].history.has_changes()
    ]
    if not changed:
        return
    for key in changed:
        before = old.get(key, old.get("*", 0))
        # A phone's change keeps its own time; one made on the server now is newer than anything stored.
        old[key] = max(at, before) if at is not None else max(now_ms(), before + 1)
    o.stamps = old


# Counting changes


def _household(session: Session) -> int:
    hid = household_of(session)
    if hid is None:
        raise RuntimeError("household data written outside a household's session")
    return hid


def _next_rev(session: Session) -> int:
    """One rev per transaction and household. The UPDATE locks the counter row until commit, so revs commit in order.

    A job (reminders) may write for several households in one transaction: each gets its own counter's rev.
    """
    hid = _household(session)
    revs = session.info.setdefault(_REV_KEY, {})
    if hid in revs:
        return revs[hid]
    with session.no_autoflush:
        rev = session.execute(
            update(SyncState)
            .where(SyncState.household_id == hid)
            .values(rev=SyncState.rev + 1)
            .returning(SyncState.rev)
        ).scalar()
        if rev is None:
            session.execute(insert(SyncState).values(household_id=hid, rev=1, purged_rev=0))
            rev = 1
    revs[hid] = rev
    return rev


@event.listens_for(Session, "before_flush")
def _stamp(session: Session, _ctx, _instances) -> None:
    categories.ensure(session)  # first: the categories it adds are stamped too
    written = [o for o in session.new if isinstance(o, Synced)]
    written += [o for o in session.dirty if isinstance(o, Synced) and session.is_modified(o)]
    gone = [o for o in session.deleted if isinstance(o, Synced)]
    if not written and not gone:
        return
    rev = _next_rev(session)
    for o in written:
        _stamp_columns(session, o, o in session.new)
        o.rev = rev
    for o in gone:
        session.add(SyncTombstone(uid=o.uid, kind=NAMES[type(o)], rev=rev, deleted_at=datetime.now(UTC)))


@event.listens_for(Session, "after_commit")
def _committed(session: Session) -> None:
    revs = session.info.pop(_REV_KEY, None)
    if revs:
        live.changes.changed(max(revs.values()))


@event.listens_for(Session, "after_rollback")
def _forget_rev(session: Session) -> None:
    session.info.pop(_REV_KEY, None)


def cursor(s: Session) -> tuple[int, int]:
    """The committed counter and the rev up to which tombstones were purged."""
    state = s.get(SyncState, _household(s))
    return (state.rev, state.purged_rev) if state else (0, 0)


def reload_phones(s: Session) -> None:
    """Every phone that synced before now fetches everything again on its next sync."""
    rev = _next_rev(s)
    s.execute(update(SyncState).where(SyncState.household_id == _household(s)).values(purged_rev=rev))


# Pull


def _uid_maps(s: Session) -> dict[str, dict[int, str]]:
    maps = {}
    for model in TABLES.values():
        maps[model.__tablename__] = {i: u for i, u in s.execute(select(_pk(model), model.uid))}  # type: ignore[attr-defined]
    return maps


def _pk(model: type[Synced]):
    """The row's own key: `id`, or `user_id` for a member's reminder settings."""
    return inspect(model).primary_key[0]


def dump(obj: Synced, uids: dict[str, dict[int, str]]) -> dict:
    """Every column as stored, plus `<name>_uid` beside each reference so the phone can link rows it made itself."""
    out: dict = {}
    for col in obj.__table__.columns:  # type: ignore[attr-defined]
        if col.key == "stamps":
            continue  # the server's business; the phones only need the values
        v = getattr(obj, col.key)
        out[col.key] = v.isoformat() if isinstance(v, date | datetime) else v
        for fk in col.foreign_keys:
            target = fk.column.table.name
            if target in _BY_TABLE:
                out[col.key.removesuffix("_id") + "_uid"] = uids[target].get(v) if v is not None else None
    if isinstance(obj, ShoppingList):
        out["store_uids"] = [st.uid for st in obj.stores]
    # Members are not synced: their names come along for the check view.
    if isinstance(obj, ProductRating):
        out["user_name"] = obj.user.display_name if obj.user else None
    if isinstance(obj, ProductHistory):
        by = object_session(obj).get(User, obj.never_buy_by) if obj.never_buy_by else None  # type: ignore[union-attr]
        out["never_buy_by_name"] = by.display_name if by else None

    return out


def pull(s: Session, since: int, me: int | None = None) -> dict:
    """What changed after `since`, as `me` may see it. A first sync, or one older than the kept tombstones,
    gets everything."""
    rev, purged = cursor(s)
    reset = since <= 0 or since < purged or since > rev
    uids = _uid_maps(s)
    changes: dict[str, list[dict]] = {}
    hidden: list[dict] = []
    for name, model in TABLES.items():
        q = select(model).where(model.rev <= rev)
        if not reset:
            q = q.where(model.rev > since)
        rows = list(s.scalars(q.order_by(model.rev, _pk(model))))
        if model in PRIVATE:
            visible = PRIVATE[model](me or 0)
            seen = set(s.scalars(select(model.uid).where(model.uid.in_([o.uid for o in rows]), visible)))
            hidden += [{"table": name, "uid": o.uid} for o in rows if o.uid not in seen]
            rows = [o for o in rows if o.uid in seen]
        changes[name] = [dump(o, uids) for o in rows]
    deleted = []
    if not reset:
        q = select(SyncTombstone).where(SyncTombstone.rev > since, SyncTombstone.rev <= rev)
        deleted = [{"table": t.kind, "uid": t.uid} for t in s.scalars(q.order_by(SyncTombstone.rev))] + hidden
    return {"cursor": rev, "reset": reset, "changes": changes, "deleted": deleted, "clock": clock()}


# Push helpers


class Gone(Exception):
    """The row was deleted on the server (a tombstone exists)."""

    def __init__(self, what: str) -> None:
        super().__init__(f"{what} was deleted")
        self.what = what


def find[T: Synced](s: Session, model: type[T], uid: str) -> T | None:
    """The row with this uid, following a merge. Raises Gone for a deleted row, None if never seen."""
    target = s.scalar(select(SyncAlias.target_uid).where(SyncAlias.uid == uid)) or uid
    obj = s.scalar(select(model).where(model.uid == target))
    if obj is None and s.get(SyncTombstone, target) is not None:
        raise Gone(NAMES[model])
    return obj


def merged(s: Session, uid: str, into: Synced) -> None:
    if uid != into.uid and s.get(SyncAlias, uid) is None:
        s.add(SyncAlias(uid=uid, target_uid=into.uid))


def done_before(s: Session, action_id: str) -> dict | None:
    row = s.scalar(select(SyncAction).where(SyncAction.id == action_id))
    return row.result if row else None


def purge(s: Session, today: datetime | None = None) -> None:
    """Forget tombstones, action ids and merges older than KEEP_DAYS."""
    limit = (today or datetime.now(UTC)) - timedelta(days=KEEP_DAYS)
    s.execute(delete(SyncAction).where(SyncAction.applied_at < limit))
    s.execute(delete(SyncAlias).where(SyncAlias.created_at < limit))
    top = s.scalar(select(func.max(SyncTombstone.rev)).where(SyncTombstone.deleted_at < limit))
    if top is not None:
        s.execute(delete(SyncTombstone).where(SyncTombstone.deleted_at < limit))
        s.execute(
            update(SyncState)
            .where(SyncState.household_id == _household(s), SyncState.purged_rev < top)
            .values(purged_rev=top)
        )
