"""Rules that span tables: using things up, restocking, sorting a list for a store."""

from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from fooddex.models import ListEntry, Product, ShoppingList, StockItem, Store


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


def put_on_list(s: Session, product: Product, reason: str) -> ListEntry | None:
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
    s.add(e)
    s.flush()
    return e


def use(s: Session, item: StockItem, amount: float) -> tuple[float, ListEntry | None]:
    """Take `amount` from a batch. When the product runs out (or hits its minimum) it goes on the list."""
    product = item.product
    item.quantity = round(item.quantity - amount, 3)
    if item.quantity <= 0:
        s.delete(item)
    s.flush()
    left = in_stock(s, product.id)
    added = None
    if left <= 0:
        added = put_on_list(s, product, "used_up")
    elif product.min_stock and left <= product.min_stock:
        added = put_on_list(s, product, "restock")
    return left, added


def use_soon(s: Session, days: int, today: date | None = None) -> list[StockItem]:
    limit = (today or date.today()) + timedelta(days=days)
    q = select(StockItem).where(StockItem.expires_on.is_not(None), StockItem.expires_on <= limit)
    return list(s.scalars(q.order_by(StockItem.expires_on)))


def sorted_entries(entries: list[ListEntry], store: Store | None) -> list[dict]:
    """Group open and done entries by category in the store's walking order.

    Categories the store doesn't know yet go last, alphabetically.
    """
    order = {c: i for i, c in enumerate(store.category_order if store else [])}
    groups: dict[str, list[ListEntry]] = {}
    for e in entries:
        groups.setdefault(e.category, []).append(e)
    names = sorted(groups, key=lambda c: (order.get(c, len(order)), c.lower()))
    return [{"category": c, "entries": groups[c]} for c in names]
