"""Categories: list, add, rename, recolour, reorder, hide and delete the groups items sort under."""

from flask import jsonify, request
from sqlalchemy import func, select

from fooddex import categories, schemas, serialize
from fooddex.api import api, body, db
from fooddex.api.inventory import _raise
from fooddex.errors import ApiError, not_found
from fooddex.models import Category, ItemType, Product


def _counts(s, model) -> dict[str, int]:
    return dict(s.execute(select(model.category, func.count()).group_by(model.category)).all())


def _taken(s, names: list[str | None], exclude: int | None = None) -> None:
    for n in names:
        if n and categories.find(s, n, exclude) is not None:
            raise ApiError(409, "exists", "A category with this name already exists")


@api.get("/categories")
def category_keys():
    """The keys of the categories to offer, in the household's order (what products and entries store)."""
    with db().session() as s:
        stmt = select(Category.key).where(Category.hidden.is_(False)).order_by(Category.position, Category.id)
        return jsonify(list(s.scalars(stmt)))


@api.get("/categories/all")
def list_categories():
    """Every category with its names, icon, colour and order, and how many items and products are in it.

    Hidden ones come only with `hidden=1`.
    """
    with db().session() as s:
        stmt = select(Category).order_by(Category.position, Category.id)
        if not request.args.get("hidden"):
            stmt = stmt.where(Category.hidden.is_(False))
        items, products = _counts(s, ItemType), _counts(s, Product)
        return jsonify([serialize.category(c, items.get(c.key, 0), products.get(c.key, 0)) for c in s.scalars(stmt)])


@api.post("/categories")
def create_category():
    data = body(schemas.CategoryIn)
    with db().session() as s:
        _taken(s, [data.name_de, data.name_en])
        c = categories.create(s, **data.model_dump())
        s.flush()
        return jsonify(serialize.category(c)), 201


@api.patch("/categories/<int:cid>")
def update_category(cid: int):
    data = body(schemas.CategoryPatch)
    with db().session() as s:
        c = s.get(Category, cid) or _raise(not_found("Category"))
        fields = data.model_dump(exclude_unset=True)
        _taken(s, [fields.get("name_de"), fields.get("name_en")], exclude=c.id)
        categories.edit(c, fields)
        s.flush()
        return jsonify(serialize.category(c, *_one_count(s, c.key)))


def _one_count(s, key: str) -> tuple[int, int]:
    n = s.scalar(select(func.count()).select_from(ItemType).where(ItemType.category == key)) or 0
    m = s.scalar(select(func.count()).select_from(Product).where(Product.category == key)) or 0
    return n, m


@api.post("/categories/order")
def order_categories():
    data = body(schemas.CategoryOrder)
    with db().session() as s:
        rows = list(s.scalars(select(Category).order_by(Category.position, Category.id)))
        by_id = {c.id: c for c in rows}
        if missing := [i for i in data.ids if i not in by_id]:
            raise ApiError(404, "not_found", f"Category {missing[0]} not found")
        first = list(dict.fromkeys(data.ids))
        ordered = [by_id[i] for i in first] + [c for c in rows if c.id not in set(first)]
        for pos, c in enumerate(ordered):
            if c.position != pos:
                c.position = pos
        s.flush()
        return jsonify([serialize.category(c) for c in ordered])


@api.delete("/categories/<int:cid>")
def delete_category(cid: int):
    """A starter category is hidden; the household's own is deleted and its items move to `into` (an id)
    or to "Other".
    """
    with db().session() as s:
        c = s.get(Category, cid) or _raise(not_found("Category"))
        into = request.args.get("into", type=int)
        target = (s.get(Category, into) or _raise(not_found("Category"))) if into else None
        categories.remove(s, c, target)
        return "", 204
