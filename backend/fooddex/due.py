"""Due score (#56): how urgently a batch should be used, to rank "Use first". Higher is sooner.

Mirrors `packages/core/src/due.ts`, so the order is the same online and offline. Reminders can use it to
pick what to mention.

- Days left (best-before or the opened countdown, whichever is earlier, see fooddex.opened): past or
  today is 100, then 80 % of that for each day more (1 day 80, 3 days 51, a week 21).
- Opened: +10, an open package goes off faster than its date says.
- Almost empty (open, a quarter full or less): +5, finish it before opening the next.
- More to get through (with a date): +2 for each piece beyond the first, at most +8.
"""

from datetime import date

from fooddex import opened
from fooddex.models import StockItem


def score(item: StockItem, today: date | None = None) -> int:
    until = opened.use_by(item)
    days = (until - (today or date.today())).days if until else None
    out = 0
    if days is not None:
        out += 100 if days <= 0 else round(100 * 0.8**days)
        out += min(max(item.quantity - 1, 0), 4) * 2
    if item.opened_on is not None:
        out += 10
    if item.fill_percent is not None and item.fill_percent <= 25:
        out += 5
    return int(out)


def rank(items: list[StockItem], today: date | None = None) -> list[StockItem]:
    """Most urgent first; equal scores by date, then as they came."""

    def key(i: StockItem) -> tuple:
        until = opened.use_by(i)
        return (-score(i, today), until or date.max, i.id)

    return sorted(items, key=key)
