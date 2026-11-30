"""Items that come back on a schedule (#51): "bread every week", "water filter every 2 months".

Not tied to stock: on the item's `repeat_next` day the job puts it on its list (reason `repeat`), unless it
is there already, and moves the date on by its period. Days missed while the server was down catch up
once: the item goes on the list one time and the next date lands after today.
"""

import calendar
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from fooddex import services
from fooddex.config import Settings
from fooddex.db import HOUSEHOLD
from fooddex.jobs import job
from fooddex.models import Household, ItemType


def add_period(day: date, every: int, unit: str) -> date:
    """`every` days, weeks or months after `day`. A month on from 31 January is the last of February."""
    if unit == "day":
        return date.fromordinal(day.toordinal() + every)
    if unit == "week":
        return date.fromordinal(day.toordinal() + 7 * every)
    months = day.year * 12 + day.month - 1 + every
    y, m = divmod(months, 12)
    return date(y, m + 1, min(day.day, calendar.monthrange(y, m + 1)[1]))


def next_after(start: date, every: int, unit: str, today: date) -> date:
    """The first date of the schedule that began on `start` that comes after `today`."""
    d, n = start, 0
    while d <= today:
        n += 1
        d = add_period(start, every * n, unit)  # from the start each time, so 31 Jan stays the month's end
    return d


def due(s: Session, today: date) -> list[ItemType]:
    """Repeating items whose day has come, in the session's household."""
    q = select(ItemType).where(
        ItemType.repeat_every > 0, ItemType.repeat_next.is_not(None), ItemType.repeat_next <= today
    )
    return [t for t in s.scalars(q) if not t.hidden]


def run(s: Session, today: date) -> int:
    """Puts every due item on its list and moves its date on. Returns how many it added."""
    added = 0
    for t in due(s, today):
        if services.put_type_on_list(s, t, "repeat"):
            added += 1
        t.repeat_next = next_after(t.repeat_next, t.repeat_every, t.repeat_unit, today)  # type: ignore[arg-type]
    s.flush()
    return added


@job("repeats", daily_at=time(5, 0))
def put_repeats_on_lists(s: Session, now: datetime) -> None:
    """Early in the morning (local time), so the day's items are on the list before the shop."""
    today = now.astimezone(ZoneInfo(Settings().timezone)).date()
    try:
        for hid in s.scalars(select(Household.id)).all():
            s.info[HOUSEHOLD] = hid
            run(s, today)
    finally:
        s.info.pop(HOUSEHOLD, None)
