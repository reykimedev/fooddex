"""Store match (#112): products from the history worth a look in the store being shopped.

Two reasons, so nothing the household likes is forgotten while walking the store:

- on sale: the latest own price for the product at this branch (or its chain, for a chain-wide price)
  is a discounted one, seen in the last SALE_DAYS days. Shown even with some at home: a chance to stock up.
- in the aisle: a liked product (fooddex.history.liked) with none at home, that sits in an aisle the
  list already walks (an aisle with open entries).

Never-buy products and products already on an open list (or whose item is, as "any milk") never come up.
Only the product is returned, without ratings or taste notes. Only the household's own prices count;
store offers from outside come later, read-only and off by switch (decision 0021).
"""

from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from fooddex import availability as av
from fooddex import history, services
from fooddex.models import Aisle, ItemType, ListEntry, Price, Product, ProductHistory, StockItem, Store

SALE_DAYS = 14
LIMIT = 8


@dataclass
class Match:
    product: Product
    reason: str  # on_sale | in_aisle
    aisle: Aisle | None
    price: Price | None


def aisle_of(
    name: str,
    category: str,
    form: str | None,
    by_name: dict,
    by_category: dict,
    placements: dict,
    tags: list[str] | None = None,
    by_tag: dict | None = None,
    item: ItemType | None = None,
):
    """The aisle a product sits in at a store, the way the list sorts it (fooddex.services.sorted_entries)."""
    return services.aisle_for(name, category, form, tags, by_name, by_category, by_tag or {}, placements, item)


def latest_prices(s: Session, store: Store, since: date) -> dict[int, Price]:
    """Product -> its latest own price at this branch, or chain-wide at its chain, since `since`."""
    here = Price.store_id == store.id
    if store.chain_id is not None:
        here = here | ((Price.store_id.is_(None)) & (Price.chain_id == store.chain_id))
    out: dict[int, Price] = {}
    for p in s.scalars(select(Price).where(here, Price.seen_on >= since).order_by(Price.seen_on, Price.id)):
        out[p.product_id] = p
    return out


def matches(s: Session, store: Store, list_id: int | None = None, today: date | None = None) -> list[Match]:
    today = today or date.today()
    listed = s.execute(select(ListEntry.product_id, ListEntry.type_id).where(ListEntry.done.is_(False))).all()
    listed_products = {p for p, _ in listed if p}
    listed_types = {t for p, t in listed if t and not p}
    held = {
        pid
        for (pid,) in s.execute(
            select(StockItem.product_id).group_by(StockItem.product_id).having(func.sum(StockItem.quantity) > 0)
        )
    }
    aisles = services.store_aisles(s, store)
    by_name = {a.name.lower(): a for a in aisles}
    by_category = {c: a for a in aisles for c in a.categories}
    by_tag = services.tag_index(aisles)
    placements = services.store_placements(s, store)
    # The aisles the list walks: where its open entries are, at this store.
    walked = {g["aisle_id"] for g in services.sorted_entries(s, _open_entries(s, list_id), store) if g["aisle_id"]}
    prices = latest_prices(s, store, today - timedelta(days=SALE_DAYS))
    rules = av.all_rules(s)

    sale: list[Match] = []
    near: list[Match] = []
    q = (
        select(ProductHistory)
        .where(ProductHistory.never_buy.is_(False))
        .options(selectinload(ProductHistory.ratings), selectinload(ProductHistory.product).selectinload(Product.type))
    )
    for h in s.scalars(q):
        p = h.product
        if p.id in listed_products or (p.type_id and p.type_id in listed_types):
            continue
        price = prices.get(p.id)
        aisle = aisle_of(
            p.name,
            p.category,
            p.form,
            by_name,
            by_category,
            placements,
            services.aisle_tags(p.type),
            by_tag,
            p.type,
        )
        if price is not None and price.discounted:
            sale.append(Match(p, "on_sale", aisle, price))
            continue
        if p.id in held or not aisle or aisle.id not in walked or not history.liked(h):
            continue
        if av.verdict(av.where(rules, av.Subject.of(p, p.type, p.name)), store):
            continue  # not to be had here
        near.append(Match(p, "in_aisle", aisle, price))
    near.sort(key=lambda m: (m.aisle.position if m.aisle else 0, m.product.name.lower()))
    sale.sort(key=lambda m: m.product.name.lower())
    return (sale + near)[:LIMIT]


def _open_entries(s: Session, list_id: int | None) -> list[ListEntry]:
    if list_id is None:
        return []
    return list(s.scalars(select(ListEntry).where(ListEntry.list_id == list_id, ListEntry.done.is_(False))))
