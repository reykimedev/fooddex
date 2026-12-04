"""Product history: every product the household has had, with ratings, taste notes and a never-buy flag.

History is kept apart from stock. A product in the history may be used up long ago, so the check view
says both: what the household thought of it, and whether there is any at home right now.
"""

from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from fooddex.models import ListEntry, Product, ProductHistory, ProductRating, StockItem


def entry(s: Session, product: Product) -> ProductHistory:
    """The product's history entry, made when it has none yet."""
    h = s.scalar(select(ProductHistory).where(ProductHistory.product_id == product.id))
    if h is None:
        h = ProductHistory(product_id=product.id, first_seen_at=product.created_at or datetime.now(UTC))
        s.add(h)
        s.flush()
    return h


def bought(s: Session, e: ListEntry) -> None:
    """Ticked off a shopping list. Only an entry for an exact product: "any milk" names no product."""
    if e.product_id is None:
        return
    product = s.get(Product, e.product_id)
    if product is not None:
        entry(s, product).last_bought_at = datetime.now(UTC)


def added(s: Session, product: Product) -> None:
    """Put in stock (scanned and added, bought, or topped up)."""
    h = entry(s, product)
    h.last_added_at = datetime.now(UTC)
    h.times_added = (h.times_added or 0) + 1


def rate(s: Session, product: Product, user_id: int, stars: int | None, note: str | None) -> ProductHistory:
    """One member's own rating and taste note; no stars and no note removes it. Others' ratings stay."""
    h = entry(s, product)
    r = s.scalar(select(ProductRating).where(ProductRating.history_id == h.id, ProductRating.user_id == user_id))
    if stars is None and note is None:
        if r:
            s.delete(r)
    else:
        if r is None:
            r = ProductRating(history_id=h.id, user_id=user_id)
            s.add(r)
        r.stars, r.note, r.updated_at = stars, note, datetime.now(UTC)
    s.flush()
    s.expire(h)
    return h


def never_buy(s: Session, product: Product, user_id: int, flag: bool, fields: set[str] | None = None) -> ProductHistory:
    """One flag for the household; anyone can set or clear it. `fields` (from a phone's change) leaves the
    flag alone when someone changed it more recently."""
    h = entry(s, product)
    if fields is None or "never_buy" in fields:
        h.never_buy = flag
        h.never_buy_by = user_id if flag else None
        h.never_buy_at = datetime.now(UTC) if flag else None
    s.flush()
    return h


# Buy again? (#111): products the household liked, bought some weeks ago, and has none of now.
DEFAULT_GAP = timedelta(weeks=3)
MIN_GAP, MAX_GAP = timedelta(weeks=1), timedelta(weeks=12)


def usual_gap(h: ProductHistory) -> timedelta:
    """How long the household usually goes between two of this product (its average gap so far)."""
    if (h.times_added or 0) < 2 or not h.last_added_at or not h.first_seen_at:
        return DEFAULT_GAP
    gap = (_aware(h.last_added_at) - _aware(h.first_seen_at)) / (h.times_added - 1)
    return min(max(gap, MIN_GAP), MAX_GAP)


def _aware(t: datetime) -> datetime:
    return t.replace(tzinfo=UTC) if t.tzinfo is None else t


def liked(h: ProductHistory) -> bool:
    """Rated 4 stars or more on average, or, unrated, bought three times or more."""
    stars = [r.stars for r in h.ratings if r.stars]
    return sum(stars) / len(stars) >= 4 if stars else (h.times_added or 0) >= 3


def buy_again(s: Session, now: datetime | None = None, limit: int = 6) -> list[Product]:
    """Liked products whose usual gap has passed since they were last put in stock, with none of them
    (or of their item) at home and none on an open list; never-buy ones never. Most overdue first."""
    now = now or datetime.now(UTC)
    held_products = {
        pid
        for (pid,) in s.execute(
            select(StockItem.product_id).group_by(StockItem.product_id).having(func.sum(StockItem.quantity) > 0)
        )
    }
    held_types = {
        t
        for (t,) in s.execute(
            select(Product.type_id).where(Product.id.in_(held_products), Product.type_id.is_not(None))
        )
    }
    listed = s.execute(select(ListEntry.product_id, ListEntry.type_id).where(ListEntry.done.is_(False))).all()
    listed_products = {p for p, _ in listed if p}
    listed_types = {t for p, t in listed if t and not p}  # "any milk" covers every milk
    out: list[tuple[float, Product]] = []
    q = (
        select(ProductHistory)
        .where(ProductHistory.never_buy.is_(False), ProductHistory.last_added_at.is_not(None))
        .options(selectinload(ProductHistory.ratings), selectinload(ProductHistory.product))
    )
    for h in s.scalars(q):
        p = h.product
        if (
            p.id in held_products
            or p.id in listed_products
            or (p.type_id and (p.type_id in held_types or p.type_id in listed_types))
        ):
            continue
        if not liked(h):
            continue
        overdue = (now - _aware(h.last_added_at)) / usual_gap(h)
        if overdue >= 1:
            out.append((overdue, p))
    out.sort(key=lambda x: -x[0])
    return [p for _, p in out[:limit]]
