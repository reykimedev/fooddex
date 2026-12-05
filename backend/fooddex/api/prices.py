"""Prices: what a product usually costs, per store. Always an estimate, never a fixed price.

The household's own prices come first. Open Prices (fooddex.open_prices) fills in for stores the
household has no recent price from.
"""

from datetime import UTC, date, datetime, timedelta
from statistics import median

from flask import jsonify, request
from sqlalchemy import select

from fooddex import open_prices, schemas
from fooddex.api import api, body, db, settings
from fooddex.api.inventory import _raise
from fooddex.errors import not_found
from fooddex.models import (
    ItemType,
    ListEntry,
    OpenPrice,
    OpenPriceFetch,
    Price,
    Product,
    ShoppingList,
    Store,
    StoreChain,
)

# Own prices older than this still show in the history but no longer count for the usual price.
USUAL_DAYS = 180
REFETCH_DAYS = 7
ATTRIBUTION = "Open Prices, Open Food Facts (ODbL)"


def _aware(t: datetime) -> datetime:
    return t if t.tzinfo else t.replace(tzinfo=UTC)


def _price(p: Price) -> dict:
    return {
        "id": p.id,
        "product_id": p.product_id,
        "store_id": p.store_id,
        "chain_id": p.chain_id,
        "amount_cents": p.amount_cents,
        "currency": p.currency,
        "seen_on": p.seen_on.isoformat(),
        "discounted": p.discounted,
        "source": p.source,
    }


def _open_price(o: OpenPrice) -> dict:
    return {
        "id": o.id,
        "amount_cents": o.amount_cents,
        "currency": o.currency,
        "seen_on": o.seen_on.isoformat(),
        "discounted": o.discounted,
        "shop": o.shop,
        "city": o.city,
    }


def _refresh_open_prices(s, barcode: str) -> None:
    """Ask Open Prices at most once a week per barcode; after a failure, try again a day later."""
    cfg = settings()
    if not cfg.open_prices_enabled:
        return
    now = datetime.now(UTC)
    fetch = s.get(OpenPriceFetch, barcode)
    if fetch and _aware(fetch.fetched_at) > now - timedelta(days=REFETCH_DAYS):
        return
    rows = open_prices.lookup(cfg.open_prices_base_url, barcode)
    fetch = fetch or OpenPriceFetch(barcode=barcode)
    fetch.fetched_at = now if rows is not None else now - timedelta(days=REFETCH_DAYS - 1)
    s.add(fetch)
    for row in rows or []:
        s.merge(OpenPrice(**row, fetched_at=now))
    s.flush()


def _label(store: Store | None, chain: StoreChain | None) -> str | None:
    if store is not None:
        return f"{store.chain.name} {store.name}" if store.chain else store.name
    return chain.name if chain is not None else None


def estimates(s, product: Product, today: date | None = None) -> dict:
    """Usual price per store or chain: the median of the household's recent prices there,
    else the newest Open Prices price at a shop of that name."""
    today = today or date.today()
    since = today - timedelta(days=USUAL_DAYS)
    own = list(
        s.scalars(select(Price).where(Price.product_id == product.id).order_by(Price.seen_on.desc(), Price.id.desc()))
    )
    groups: dict[tuple, list[Price]] = {}
    for p in own:
        if p.seen_on >= since:
            key = ("store", p.store_id) if p.store_id else ("chain", p.chain_id)
            groups.setdefault(key, []).append(p)

    out = []
    covered_chains: set[str] = set()
    for (kind, ref), ps in groups.items():
        store = s.get(Store, ref) if kind == "store" else None
        chain = store.chain if store else (s.get(StoreChain, ref) if ref else None)
        if chain is not None:
            covered_chains.add(chain.name.casefold())
        out.append(
            {
                "store_id": store.id if store else None,
                "chain_id": chain.id if chain else None,
                "label": _label(store, chain),
                "amount_cents": round(median(p.amount_cents for p in ps)),
                "currency": ps[0].currency,
                "count": len(ps),
                "last_on": ps[0].seen_on.isoformat(),
                "source": "own",
            }
        )

    cached = []
    if product.barcode:
        cached = list(
            s.scalars(
                select(OpenPrice)
                .where(OpenPrice.barcode == product.barcode, OpenPrice.seen_on >= today - timedelta(days=365))
                .order_by(OpenPrice.seen_on.desc(), OpenPrice.id.desc())
            )
        )
    chains = {c.name.casefold(): c for c in s.scalars(select(StoreChain))}
    seen_shops: set[str] = set()
    for o in cached:
        shop = (o.shop or "").casefold()
        if shop in seen_shops or shop in covered_chains:
            continue
        seen_shops.add(shop)
        chain = chains.get(shop)
        out.append(
            {
                "store_id": None,
                "chain_id": chain.id if chain else None,
                "label": chain.name if chain else o.shop,
                "amount_cents": o.amount_cents,
                "currency": o.currency,
                "count": 1,
                "last_on": o.seen_on.isoformat(),
                "source": "open_prices",
            }
        )

    recent_own = [p for ps in groups.values() for p in ps]
    if recent_own:
        overall = {"amount_cents": round(median(p.amount_cents for p in recent_own)), "source": "own"}
    elif cached:
        overall = {"amount_cents": cached[0].amount_cents, "source": "open_prices"}
    else:
        overall = None
    return {
        "product_id": product.id,
        "estimate": overall,
        "estimates": sorted(out, key=lambda e: (e["source"] != "own", e["label"] or "")),
        "prices": [_price(p) for p in own],
        "open_prices": [_open_price(o) for o in cached[:20]],
        "attribution": ATTRIBUTION if cached else None,
    }


def new_price(
    product_id: int,
    store: Store | None,
    chain: StoreChain | None,
    amount_cents: int,
    seen_on: date | None,
    discounted: bool,
    source: str,
    uid: str | None = None,
) -> Price:
    """A price at a branch (its chain comes along), at a chain in general, or at no known store."""
    p = Price(
        product_id=product_id,
        store_id=store.id if store else None,
        chain_id=store.chain_id if store else (chain.id if chain else None),
        amount_cents=amount_cents,
        seen_on=seen_on or date.today(),
        discounted=discounted,
        source=source,
    )
    if uid:
        p.uid = uid
    return p


@api.get("/products/<int:pid>/prices")
def product_prices(pid: int):
    with db().session() as s:
        product = s.get(Product, pid) or _raise(not_found("Product"))
        if product.barcode and request.args.get("refresh", "1") != "0":
            _refresh_open_prices(s, product.barcode)
        return jsonify(estimates(s, product))


@api.post("/products/<int:pid>/prices")
def add_price(pid: int):
    data = body(schemas.PriceIn)
    with db().session() as s:
        s.get(Product, pid) or _raise(not_found("Product"))
        store = (s.get(Store, data.store_id) or _raise(not_found("Store"))) if data.store_id is not None else None
        chain = (s.get(StoreChain, data.chain_id) or _raise(not_found("Chain"))) if data.chain_id is not None else None
        p = new_price(pid, store, chain, data.amount_cents, data.seen_on, data.discounted, data.source)
        s.add(p)
        s.flush()
        return jsonify(_price(p)), 201


@api.delete("/prices/<int:price_id>")
def delete_price(price_id: int):
    with db().session() as s:
        p = s.get(Price, price_id) or _raise(not_found("Price"))
        s.delete(p)
    return "", 204


@api.get("/types/<int:tid>/prices")
def type_prices(tid: int):
    """The price range across a type's products (Milk: CHF 1.20 to 2.40), from what is already known.

    Asks Open Prices for nothing new, so a type with many products stays fast.
    """
    with db().session() as s:
        t = s.get(ItemType, tid) or _raise(not_found("Type"))
        rows = []
        for product in s.scalars(select(Product).where(Product.type_id == tid).order_by(Product.name)):
            est = estimates(s, product)["estimate"]
            if est:
                rows.append({"product_id": product.id, "name": product.name, **est})
        rows.sort(key=lambda r: r["amount_cents"])
        return jsonify(
            {
                "type_id": t.id,
                "min_cents": rows[0]["amount_cents"] if rows else None,
                "max_cents": rows[-1]["amount_cents"] if rows else None,
                "currency": "CHF",
                "preferred_product_id": t.preferred_product_id,
                "products": rows,
            }
        )


# Units where the amount counts packs, so the price is multiplied; for 500 g or 2 l the product is the pack.
_COUNTED = {None, "pcs", "pack"}


def _entry_cents(s, entry: ListEntry, store: Store | None, cache: dict) -> int | None:
    """An estimate for one open list entry at the store the list is sorted for (else anywhere)."""

    def product_cents(product: Product) -> int | None:
        if product.id not in cache:
            cache[product.id] = estimates(s, product)
        est = cache[product.id]
        if store is not None:
            for e in est["estimates"]:
                if e["store_id"] == store.id:
                    return e["amount_cents"]
            for e in est["estimates"]:
                if e["store_id"] is None and store.chain_id and e["chain_id"] == store.chain_id:
                    return e["amount_cents"]
        return est["estimate"]["amount_cents"] if est["estimate"] else None

    if entry.product is not None:
        return product_cents(entry.product)
    if entry.type is not None:
        t = entry.type
        if t.preferred_product_id and (preferred := s.get(Product, t.preferred_product_id)):
            cents = product_cents(preferred)
            if cents is not None:
                return cents
        known = [c for p in t.products if (c := product_cents(p)) is not None]
        return round(median(known)) if known else None
    return None


@api.get("/lists/<int:lid>/total")
def list_total(lid: int):
    """A rough total for the open entries of a list: always an estimate, and entries without a price are counted."""
    with db().session() as s:
        s.get(ShoppingList, lid) or _raise(not_found("List"))
        store_id = request.args.get("store_id", type=int)
        store = s.get(Store, store_id) if store_id else None
        entries = s.scalars(select(ListEntry).where(ListEntry.list_id == lid, ListEntry.done.is_(False)))
        total = priced = missing = 0
        cache: dict = {}
        for e in entries:
            cents = _entry_cents(s, e, store, cache)
            if cents is None:
                missing += 1
                continue
            times = max(1, round(e.amount)) if e.amount and e.unit in _COUNTED else 1
            total += cents * times
            priced += 1
        return jsonify(
            {
                "list_id": lid,
                "store_id": store.id if store else None,
                "total_cents": total,
                "currency": "CHF",
                "priced": priced,
                "missing": missing,
            }
        )
