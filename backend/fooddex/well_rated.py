"""Well-rated products: what the household liked enough to buy again when it runs out.

Ratings live in the product history. A product counts as well rated when its members' stars average
4 or more, and it is never well rated while it is marked never buy.
"""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from fooddex.models import ItemType, Product, ProductHistory, ProductRating

GOOD = 4.0


def stars(s: Session, product_ids: list[int]) -> dict[int, float]:
    """Average stars per product, for the rated ones that are not marked never buy."""
    if not product_ids:
        return {}
    rows = s.execute(
        select(ProductHistory.product_id, func.avg(ProductRating.stars))
        .join(ProductRating, ProductRating.history_id == ProductHistory.id)
        .where(
            ProductHistory.product_id.in_(product_ids),
            ProductHistory.never_buy.is_(False),
            ProductRating.stars.is_not(None),
        )
        .group_by(ProductHistory.product_id)
    )
    return {pid: float(avg) for pid, avg in rows}


def rating(s: Session, product: Product) -> float | None:
    """The product's average stars when they are 4 or more, else None."""
    avg = stars(s, [product.id]).get(product.id)
    return avg if avg is not None and avg >= GOOD else None


def never_buy(s: Session, product_id: int) -> bool:
    return bool(s.scalar(select(ProductHistory.never_buy).where(ProductHistory.product_id == product_id)))


def best_of_type(s: Session, t: ItemType) -> Product | None:
    """The type's best-rated product (4 stars or more), skipping never-buy ones. Ties go to the newer product."""
    ids = list(s.scalars(select(Product.id).where(Product.type_id == t.id)))
    rated = [(avg, pid) for pid, avg in stars(s, ids).items() if avg >= GOOD]
    if not rated:
        return None
    return s.get(Product, max(rated)[1])
