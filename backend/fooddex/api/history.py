"""Product history: what the household has had, what each member thought of it, and never-buy.

The check view (scanner tab) answers three questions about one product at once: is there any at home,
what did we think of it, and is it on never-buy.
"""

from datetime import UTC, datetime

from flask import g, jsonify, request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from fooddex import history, serialize, similar, store_match
from fooddex.api import api, body, db
from fooddex.api.inventory import _raise
from fooddex.errors import ApiError, not_found
from fooddex.models import ItemType, Product, ProductHistory, ProductRating, StockItem, Store, User


def _iso(t: datetime | None) -> str | None:
    return t.isoformat() if t else None


def _rating(r: ProductRating, me: int) -> dict:
    return {
        "user_id": r.user_id,
        "user_name": r.user.display_name,
        "mine": r.user_id == me,
        "stars": r.stars,
        "note": r.note,
        "updated_at": _iso(r.updated_at),
    }


def _entry(s: Session, p: Product, h: ProductHistory | None) -> dict:
    """One product with its history (None when it has none yet) and where it is at home right now."""
    me = g.user["id"]
    ratings = [_rating(r, me) for r in (h.ratings if h else [])]
    stars = [r["stars"] for r in ratings if r["stars"]]
    by = s.get(User, h.never_buy_by) if h and h.never_buy_by else None
    return {
        "product": serialize.product(p),
        "in_history": h is not None,
        "first_seen_at": _iso(h.first_seen_at) if h else None,
        "last_added_at": _iso(h.last_added_at) if h else None,
        "times_added": h.times_added if h else 0,
        "last_bought_at": _iso(h.last_bought_at) if h else None,
        "never_buy": bool(h and h.never_buy),
        "never_buy_by": by.display_name if by else None,
        "never_buy_at": _iso(h.never_buy_at) if h else None,
        "ratings": ratings,
        "my_rating": next((r for r in ratings if r["mine"]), None),
        "average_stars": round(sum(stars) / len(stars), 1) if stars else None,
        # Stock is separate: a product in the history may be long used up.
        "stock": [serialize.stock(i) for i in p.stock if i.quantity > 0],
    }


def _history(s: Session, pid: int) -> ProductHistory | None:
    return s.scalar(
        select(ProductHistory)
        .where(ProductHistory.product_id == pid)
        .options(selectinload(ProductHistory.ratings).selectinload(ProductRating.user))
    )


@api.get("/history")
def list_history():
    """The history, last bought first. `q` searches name, brand, barcode and the item's names."""
    q = (request.args.get("q") or "").strip()
    limit = min(request.args.get("limit", default=200, type=int) or 200, 500)
    with db().session() as s:
        stmt = (
            select(ProductHistory)
            .join(Product, Product.id == ProductHistory.product_id)
            .outerjoin(ItemType, ItemType.id == Product.type_id)
            .options(
                selectinload(ProductHistory.ratings).selectinload(ProductRating.user),
                selectinload(ProductHistory.product).selectinload(Product.stock).selectinload(StockItem.place),
            )
            .order_by(
                ProductHistory.last_added_at.is_(None),
                ProductHistory.last_added_at.desc(),
                ProductHistory.first_seen_at.desc(),
            )
        )
        if q:
            like = f"%{q}%"
            stmt = stmt.where(
                or_(
                    Product.name.ilike(like),
                    Product.brand.ilike(like),
                    Product.barcode == q,
                    ItemType.name_de.ilike(like),
                    ItemType.name_en.ilike(like),
                )
            )
        if request.args.get("never_buy"):
            stmt = stmt.where(ProductHistory.never_buy.is_(True))
        return jsonify([_entry(s, h.product, h) for h in s.scalars(stmt.limit(limit))])


@api.get("/history/buy-again")
def buy_again():
    """Buy again? suggestions for the shopping list: the products only, no ratings or notes."""
    with db().session() as s:
        return jsonify([serialize.product(p) for p in history.buy_again(s)])


@api.get("/history/store-match")
def store_matches():
    """History products worth a look in the store being shopped: on sale there, or in an aisle the list walks.
    The products only, no ratings or notes (fooddex.store_match)."""
    with db().session() as s:
        store = s.get(Store, request.args.get("store_id", type=int) or 0) or _raise(not_found("Store"))
        found = store_match.matches(s, store, request.args.get("list_id", type=int))
        return jsonify(
            [
                {
                    "product": serialize.product(m.product),
                    "reason": m.reason,
                    "aisle_id": m.aisle.id if m.aisle else None,
                    "aisle": m.aisle.name if m.aisle else None,
                    "amount_cents": m.price.amount_cents if m.price else None,
                }
                for m in found
            ]
        )


@api.get("/history/product/<int:pid>")
def check_product(pid: int):
    """The check view for one product, also for one without history yet."""
    with db().session() as s:
        p = s.get(Product, pid) or _raise(not_found("Product"))
        return jsonify(_entry(s, p, _history(s, pid)))


@api.get("/history/product/<int:pid>/similar")
def similar_products(pid: int):
    """Products like this one that the household has had, with their ratings and never-buy (a new mustard: the
    mustards already rated). Matched by item type, name, Open Food Facts tags, ingredients and category."""
    with db().session() as s:
        p = s.get(Product, pid) or _raise(not_found("Product"))
        had = list(
            s.scalars(
                select(ProductHistory).options(
                    selectinload(ProductHistory.ratings).selectinload(ProductRating.user),
                    selectinload(ProductHistory.product).selectinload(Product.stock).selectinload(StockItem.place),
                )
            )
        )
        by_product = {h.product_id: h for h in had}
        found = similar.similar(p, [h.product for h in had])
        return jsonify([_entry(s, x, by_product[x.id]) for x in found])


@api.get("/history/barcode/<code>")
def check_barcode(code: str):
    """The check view for a scanned barcode. Only looks at the household's products: checking adds nothing."""
    if not code.isdigit() or not 8 <= len(code) <= 14:
        raise ApiError(422, "invalid", "A barcode has 8 to 14 digits")
    with db().session() as s:
        p = s.scalar(select(Product).where(Product.barcode == code))
        if p is None:
            return jsonify({"found": None, "barcode": code}), 404
        return jsonify(_entry(s, p, _history(s, p.id)))


@api.post("/history/product/<int:pid>")
def add_to_history(pid: int):
    """Add a product to the history by hand (tried it somewhere, had it before): no stock, no rating."""
    with db().session() as s:
        p = s.get(Product, pid) or _raise(not_found("Product"))
        h = _history(s, pid)
        created = h is None
        if created:
            history.entry(s, p)
            h = _history(s, pid)
        return jsonify(_entry(s, p, h)), 201 if created else 200


class RatingIn(BaseModel):
    """Both optional: no stars and no note removes the rating."""

    stars: int | None = Field(default=None, ge=1, le=5)
    note: str | None = Field(default=None, max_length=200)

    @field_validator("note")
    @classmethod
    def _strip(cls, v: str | None) -> str | None:
        return (v or "").strip() or None


@api.put("/history/product/<int:pid>/rating")
def rate_product(pid: int):
    """The signed-in member's own rating and taste note. Other members' ratings are left alone."""
    data = body(RatingIn)
    me = g.user["id"]
    with db().session() as s:
        p = s.get(Product, pid) or _raise(not_found("Product"))
        h = history.entry(s, p)
        r = s.scalar(select(ProductRating).where(ProductRating.history_id == h.id, ProductRating.user_id == me))
        if data.stars is None and data.note is None:
            if r:
                s.delete(r)
        else:
            if r is None:
                r = ProductRating(history_id=h.id, user_id=me)
                s.add(r)
            r.stars, r.note, r.updated_at = data.stars, data.note, datetime.now(UTC)
        s.flush()
        s.expire(h)
        return jsonify(_entry(s, p, _history(s, pid)))


class NeverBuyIn(BaseModel):
    never_buy: bool


@api.put("/history/product/<int:pid>/never-buy")
def set_never_buy(pid: int):
    """One flag for the household. Anyone can set or clear it, whether or not anyone rated the product."""
    data = body(NeverBuyIn)
    with db().session() as s:
        p = s.get(Product, pid) or _raise(not_found("Product"))
        h = history.entry(s, p)
        h.never_buy = data.never_buy
        h.never_buy_by = g.user["id"] if data.never_buy else None
        h.never_buy_at = datetime.now(UTC) if data.never_buy else None
        s.flush()
        return jsonify(_entry(s, p, _history(s, pid)))
