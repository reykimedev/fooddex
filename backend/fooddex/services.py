"""Rules that span tables: using things up, restocking, sorting a list for a store."""

from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from fooddex.models import Aisle, ItemPlacement, ListEntry, Product, ShoppingList, StockItem, Store


def default_list(s: Session) -> ShoppingList:
    sl = s.scalars(select(ShoppingList).order_by(ShoppingList.position, ShoppingList.id)).first()
    if sl is None:
        sl = ShoppingList(name="Groceries", position=0)
        s.add(sl)
        s.flush()
    return sl


def in_stock(s: Session, product_id: int) -> float:
    total = s.scalar(select(func.coalesce(func.sum(StockItem.quantity), 0)).where(StockItem.product_id == product_id))
    return float(total or 0)


def add_stock(
    s: Session,
    product_id: int,
    place_id: int,
    quantity: float,
    unit: str,
    expires_on: date | None,
    uid: str | None = None,
) -> tuple[StockItem, bool]:
    """Scan and add: the same product, place, unit and expiry tops up the batch. Returns (batch, topped up)."""
    item = s.scalar(
        select(StockItem).where(
            StockItem.product_id == product_id,
            StockItem.place_id == place_id,
            StockItem.expires_on.is_(None) if expires_on is None else StockItem.expires_on == expires_on,
            StockItem.unit == unit,
        )
    )
    if item:
        item.quantity += quantity
    else:
        item = StockItem(product_id=product_id, place_id=place_id, quantity=quantity, unit=unit, expires_on=expires_on)
        if uid:
            item.uid = uid
        s.add(item)
    s.flush()
    return item, item.uid != uid if uid else False


def put_on_list(s: Session, product: Product, reason: str, uid: str | None = None) -> ListEntry | None:
    """Add the product to its list unless an open entry for it is already there."""
    list_id = product.list_id or default_list(s).id
    open_entry = s.scalar(
        select(ListEntry).where(
            ListEntry.list_id == list_id, ListEntry.product_id == product.id, ListEntry.done.is_(False)
        )
    )
    if open_entry:
        return None
    e = ListEntry(list_id=list_id, product_id=product.id, name=product.name, category=product.category, reason=reason)
    if uid:
        e.uid = uid
    s.add(e)
    s.flush()
    return e


def use(s: Session, item: StockItem, amount: float, entry_uid: str | None = None) -> tuple[float, ListEntry | None]:
    """Take `amount` from a batch. When the product runs out (or hits its minimum) it goes on the list."""
    product = item.product
    item.quantity = round(item.quantity - amount, 3)
    if item.quantity <= 0:
        s.delete(item)
    s.flush()
    left = in_stock(s, product.id)
    added = None
    if not product.auto_list:
        return left, None
    if left <= 0:
        added = put_on_list(s, product, "used_up", entry_uid)
    elif product.min_stock and left <= product.min_stock:
        added = put_on_list(s, product, "restock", entry_uid)
    return left, added


def use_soon(s: Session, days: int, today: date | None = None) -> list[StockItem]:
    limit = (today or date.today()) + timedelta(days=days)
    q = select(StockItem).where(StockItem.expires_on.is_not(None), StockItem.expires_on <= limit)
    return list(s.scalars(q.order_by(StockItem.expires_on)))


def store_aisles(s: Session, store: Store) -> list[Aisle]:
    """The aisles a branch walks: its own when it has them, otherwise its chain's."""
    if store.own_aisles or store.chain_id is None:
        q = select(Aisle).where(Aisle.store_id == store.id)
    else:
        q = select(Aisle).where(Aisle.chain_id == store.chain_id)
    return list(s.scalars(q.order_by(Aisle.position, Aisle.id)))


def store_placements(s: Session, store: Store) -> dict[str, str]:
    """Item name -> aisle name. The branch's own placements win over its chain's."""
    out: dict[str, str] = {}
    if store.chain_id is not None:
        for p in s.scalars(select(ItemPlacement).where(ItemPlacement.chain_id == store.chain_id)):
            out[p.item] = p.aisle_name
    for p in s.scalars(select(ItemPlacement).where(ItemPlacement.store_id == store.id)):
        out[p.item] = p.aisle_name
    return out


def item_key(name: str) -> str:
    return " ".join(name.lower().split())


def sorted_entries(s: Session, entries: list[ListEntry], store: Store | None) -> list[dict]:
    """Group entries by aisle in the store's walking order.

    An item placed in an aisle goes there; otherwise it follows its category. Entries whose
    category no aisle has come last, grouped by category, A to Z. Without a store: by category.
    Items only sold at another chain come at the very end, one group per chain.
    """
    aisles = store_aisles(s, store) if store else []
    placements = store_placements(s, store) if store else {}
    by_name = {a.name.lower(): a for a in aisles}
    by_category = {c: a for a in aisles for c in a.categories}
    groups: dict[tuple[int, str], dict] = {}
    here = store.chain_id if store else None
    for e in entries:
        if store and e.chain_id and e.chain_id != here:
            key = (10**7, e.chain.name.lower())
            g = groups.setdefault(
                key, {"title": e.chain.name, "aisle_id": None, "only_at": e.chain.name, "entries": []}
            )
            g["entries"].append(e)
            continue
        placed = placements.get(item_key(e.name))
        aisle = by_name.get(placed.lower()) if placed else None
        aisle = aisle or by_category.get(e.category)
        if aisle:
            key = (aisle.position, aisle.name)
            g = groups.setdefault(key, {"title": aisle.name, "aisle_id": aisle.id, "only_at": None, "entries": []})
        else:
            key = (10**6, e.category.lower())
            g = groups.setdefault(key, {"title": e.category, "aisle_id": None, "only_at": None, "entries": []})
        g["entries"].append(e)
    return [groups[k] for k in sorted(groups)]
