"""Product history: every product the household has had, with ratings, taste notes and a never-buy flag.

History is kept apart from stock. A product in the history may be used up long ago, so the check view
says both: what the household thought of it, and whether there is any at home right now.
"""

from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from fooddex.models import ListEntry, Product, ProductHistory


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
