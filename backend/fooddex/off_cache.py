"""Open Food Facts answers kept once for the whole server (decision 2026-11-30: in the database, no Valkey).

The first household to scan a barcode asks Open Food Facts; every later scan, in any household, is answered
from `off_products`. An answer is kept for 30 days, an unknown barcode for an hour (it may be added soon, or
the lookup only failed).
"""

from datetime import UTC, datetime, timedelta

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from fooddex import off
from fooddex.models import OffProduct

KEEP = timedelta(days=30)
KEEP_UNKNOWN = timedelta(hours=1)


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=UTC)


def lookup(s: Session, base_url: str, barcode: str, now: datetime | None = None) -> dict | None:
    """Like `off.lookup`, from the shared cache when it is fresh. Returns a copy the caller may change."""
    now = now or datetime.now(UTC)
    row = s.get(OffProduct, barcode)
    if row is not None and now - _aware(row.fetched_at) < (KEEP if row.info else KEEP_UNKNOWN):
        return dict(row.info) if row.info else None
    info = off.lookup(base_url, barcode)
    try:
        with s.begin_nested():
            if row is None:
                s.add(OffProduct(barcode=barcode, info=info, fetched_at=now))
            else:
                row.info, row.fetched_at = info, now
    except IntegrityError:
        pass  # another request stored the same barcode at the same moment
    return dict(info) if info else None
