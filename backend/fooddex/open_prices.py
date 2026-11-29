"""Price estimates from Open Prices, the price project of Open Food Facts (open data, ODbL).

Read-only and failing quietly (handbook decision 0021): no network means no estimate, nothing else.
Only Swiss francs and at most a year old. Rows are cached in their own table (models.OpenPrice) and
never mixed into the household's own prices.

Run `python -m fooddex.open_prices count [prices.jsonl.gz]` to count the Swiss prices in the daily dump.
"""

import gzip
import json
import logging
import sys
import tempfile
from collections.abc import Iterable, Iterator
from datetime import date, timedelta

import httpx

log = logging.getLogger(__name__)
USER_AGENT = "Fooddex/0.1 (self-hosted household inventory)"
CURRENCY = "CHF"
MAX_AGE_DAYS = 365
DUMP_URL = "https://prices.openfoodfacts.org/data/prices.jsonl.gz"


def _cents(value) -> int | None:
    try:
        cents = round(float(value) * 100)
    except (TypeError, ValueError):
        return None
    return cents if cents > 0 else None


def _date(value) -> date | None:
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def parse(item: dict, today: date | None = None) -> dict | None:
    """One Open Prices price as a row for models.OpenPrice, or None when it is no use to us."""
    if item.get("currency") != CURRENCY or not item.get("product_code"):
        return None
    cents, seen = _cents(item.get("price")), _date(item.get("date"))
    if cents is None or seen is None or seen < (today or date.today()) - timedelta(days=MAX_AGE_DAYS):
        return None
    loc = item.get("location") or {}
    shop = (loc.get("osm_brand") or loc.get("osm_name") or "").split(";")[0].strip() or None
    return {
        "id": int(item["id"]),
        "barcode": str(item["product_code"]),
        "amount_cents": cents,
        "currency": CURRENCY,
        "seen_on": seen,
        "discounted": bool(item.get("price_is_discounted")),
        "shop": shop[:120] if shop else None,
        "city": (loc.get("osm_address_city") or None) and str(loc["osm_address_city"])[:120],
    }


def lookup(base_url: str, barcode: str, client: httpx.Client | None = None) -> list[dict] | None:
    """Recent Swiss prices for one barcode, newest first. None when Open Prices could not be asked."""
    since = date.today() - timedelta(days=MAX_AGE_DAYS)
    params = {
        "product_code": barcode,
        "currency": CURRENCY,
        "date__gte": since.isoformat(),
        "order_by": "-date",
        "size": 50,
    }
    try:
        c = client or httpx.Client(timeout=5, headers={"User-Agent": USER_AGENT})
        r = c.get(f"{base_url}/api/v1/prices", params=params)
        r.raise_for_status()
        items = r.json().get("items") or []
    except (httpx.HTTPError, ValueError, AttributeError) as e:
        log.warning("open prices lookup failed", extra={"barcode": barcode, "error": str(e)})
        return None
    rows = []
    for item in items:
        try:
            row = parse(item)
        except (KeyError, TypeError, ValueError):
            row = None
        if row and row["barcode"] == barcode:
            rows.append(row)
    return rows


def count(lines: Iterable[bytes | str]) -> dict:
    """How many prices in a dump are in Swiss francs, and for how many products."""
    total = chf = recent = 0
    products: set[str] = set()
    since = date.today() - timedelta(days=MAX_AGE_DAYS)
    for line in lines:
        if not line.strip():
            continue
        total += 1
        item = json.loads(line)
        if item.get("currency") != CURRENCY:
            continue
        chf += 1
        if item.get("product_code"):
            products.add(str(item["product_code"]))
        seen = _date(item.get("date"))
        if seen and seen >= since:
            recent += 1
    return {"prices": total, "chf_prices": chf, "chf_last_year": recent, "chf_products": len(products)}


def _dump_lines(source: str) -> Iterator[bytes]:
    if not source.startswith("https://"):
        with gzip.open(source) as f:
            yield from f
        return
    with tempfile.TemporaryFile() as tmp:
        with httpx.stream("GET", source, timeout=120, headers={"User-Agent": USER_AGENT}) as r:
            r.raise_for_status()
            for chunk in r.iter_bytes():
                tmp.write(chunk)
        tmp.seek(0)
        with gzip.open(tmp) as f:
            yield from f


def main(argv: list[str]) -> int:
    if not argv or argv[0] != "count":
        print("usage: python -m fooddex.open_prices count [prices.jsonl.gz or URL]", file=sys.stderr)
        return 2
    print(json.dumps(count(_dump_lines(argv[1] if len(argv) > 1 else DUMP_URL)), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
