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


def _taken(s, names: list[str | None], exclude: int | None = None, parent: str | None = None) -> None:
    for n in names:
        if n and categories.find(s, n, exclude, parent) is not None:
            raise ApiError(409, "exists", "A category with this name already exists")


@api.get("/categories")
def category_keys():
    """The keys of the categories to offer, in the household's order (what products and entries store).
    Sub-categories are left out."""
    with db().session() as s:
        stmt = select(Category.key).where(Category.hidden.is_(False), Category.parent.is_(None))
        stmt = stmt.order_by(Category.position, Category.id)
        return jsonify(list(s.scalars(stmt)))


@api.get("/categories/all")
def list_categories():
    """Every category with its names, icon, colour and order, and how many items and products are in it.

    Its sub-categories are in `subs`. Hidden ones come only with `hidden=1`.
    """
    with db().session() as s:
        stmt = select(Category).order_by(Category.position, Category.id)
        if not request.args.get("hidden"):
            stmt = stmt.where(Category.hidden.is_(False))
        items, products = _counts(s, ItemType), _counts(s, Product)
        in_subs = dict(s.execute(select(ItemType.subcategory, func.count()).group_by(ItemType.subcategory)).all())
        rows, subs = [], {}
        for c in s.scalars(stmt):
            if c.parent is None:
                rows.append(c)
            else:
                subs.setdefault(c.parent, []).append(serialize.category(c, in_subs.get(c.key, 0)))
        return jsonify(
            [serialize.category(c, items.get(c.key, 0), products.get(c.key, 0), subs.get(c.key)) for c in rows]
        )


@api.post("/categories")
def create_category():
    data = body(schemas.CategoryIn)
    with db().session() as s:
        categories.check_parent(s, data.parent)
        _taken(s, [data.name_de, data.name_en], parent=data.parent)
        c = categories.create(s, **data.model_dump())
        s.flush()
        return jsonify(serialize.category(c)), 201


@api.patch("/categories/<int:cid>")
def update_category(cid: int):
    data = body(schemas.CategoryPatch)
    with db().session() as s:
        c = s.get(Category, cid) or _raise(not_found("Category"))
        fields = data.model_dump(exclude_unset=True)
        _taken(s, [fields.get("name_de"), fields.get("name_en")], exclude=c.id, parent=c.parent)
        categories.edit(c, fields)
        s.flush()
        return jsonify(serialize.category(c, *_one_count(s, c.key)))


def _one_count(s, key: str) -> tuple[int, int]:
    in_it = (ItemType.category == key) | (ItemType.subcategory == key)
    n = s.scalar(select(func.count()).select_from(ItemType).where(in_it)) or 0
    m = s.scalar(select(func.count()).select_from(Product).where(Product.category == key)) or 0
    return n, m


@api.post("/categories/order")
def order_categories():
    data = body(schemas.CategoryOrder)
    with db().session() as s:
        rows = list(s.scalars(select(Category).order_by(Category.position, Category.id)))
        by_id = {c.id: c for c in rows}
        # One level at a time: the sub-categories of a category, or the categories.
        parent = by_id[data.ids[0]].parent if data.ids and data.ids[0] in by_id else None
        rows = [c for c in rows if c.parent == parent]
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
