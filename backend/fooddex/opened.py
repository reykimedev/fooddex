"""Opened-on countdown: an opened package keeps for a while (milk 4 days, mustard 6 months).

The rule is a number of days: the product's own, else its item type's, else what the Open Food Facts
storage text says ("Nach dem Öffnen innerhalb von 3 Tagen verbrauchen"). An opened batch must be used by
the earlier of its best-before date and its opened-on date plus the rule.
"""

import re
from datetime import date, timedelta

from fooddex.models import Product, StockItem

MAX_DAYS = 3650
_UNITS = {
    "day": 1, "days": 1, "tag": 1, "tage": 1, "tagen": 1, "jour": 1, "jours": 1, "giorni": 1, "giorno": 1,
    "week": 7, "weeks": 7, "woche": 7, "wochen": 7, "semaine": 7, "semaines": 7, "settimana": 7, "settimane": 7,
    "month": 30, "months": 30, "monat": 30, "monate": 30, "monaten": 30, "mois": 30, "mese": 30, "mesi": 30,
}  # fmt: skip
_OPENED = re.compile(r"(after open|once open|nach (dem )?öffnen|nach anbruch|geöffnet|après ouverture|dopo l.apertura)")
_AMOUNT = re.compile(r"(\d+)\s*(?:-|bis|to|à|–)?\s*(\d+)?\s*([a-zäöüéè]+)")


def days_from_text(text: str | None) -> int | None:
    """Days an opened package keeps, read from a storage text; None when it says nothing about opening."""
    if not text:
        return None
    low = text.lower()
    m = _OPENED.search(low)
    if not m:
        return None
    # The amount after the opening phrase, else the one just before it ("3 Tage nach dem Öffnen").
    for chunk in (low[m.end() : m.end() + 80], low[max(0, m.start() - 40) : m.start()]):
        for a, b, unit in _AMOUNT.findall(chunk):
            if unit in _UNITS:
                n = int(b or a)  # "2-3 days": the longer end is what the maker says it keeps
                return min(n * _UNITS[unit], MAX_DAYS) or None
    return None


def rule(product: Product) -> int | None:
    """Days an opened package of this product keeps: its own rule, its item's, or the storage text's."""
    if product.opened_days:
        return product.opened_days
    if product.type is not None and product.type.opened_days:
        return product.type.opened_days
    return days_from_text(product.storage)


def opened_use_by(item: StockItem) -> date | None:
    """When the opened package must be used by, from the rule; None when not opened or there is no rule."""
    if item.opened_on is None:
        return None
    days = rule(item.product)
    return item.opened_on + timedelta(days=days) if days else None


def use_by(item: StockItem) -> date | None:
    """The date that counts for "use soon": the earlier of best-before and the opened countdown."""
    dates = [d for d in (item.expires_on, opened_use_by(item)) if d is not None]
    return min(dates) if dates else None
