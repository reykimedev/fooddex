"""Item types: the generic items (Milk, Mustard) that products group under and list entries name."""

import re
import unicodedata

from flask import g, jsonify, request
from sqlalchemy import func, select

from fooddex import repeats, schemas, serialize, services, similar_item  # noqa: F401  (repeats registers its job, #51)
from fooddex.api import api, body, db
from fooddex.api.inventory import _raise
from fooddex.errors import ApiError, not_found
from fooddex.models import ItemType, Product, ShoppingList, StockItem


def _stock_by_type(s) -> dict[int, float]:
    rows = s.execute(
        select(Product.type_id, func.sum(StockItem.quantity))
        .join(StockItem, StockItem.product_id == Product.id)
        .where(Product.type_id.is_not(None))
        .group_by(Product.type_id)
    )
    return {tid: float(n or 0) for tid, n in rows}


def fold(text: str) -> str:
    """Lower case without accents, so "kase" finds "Käse"."""
    return "".join(c for c in unicodedata.normalize("NFD", text.strip().lower()) if not unicodedata.combining(c))


def item_tag_names(t: ItemType) -> list[str]:
    """The household's tags and the starter tags in both languages."""
    return [*(t.tags or []), *(n for x in t.catalog_tags or [] for n in (x.get("en"), x.get("de")) if n)]


def _rank(t: ItemType, q: str) -> int:
    """0: the name starts with it, 1: the name has it, 2: a tag or other name has it, 3: no match."""
    names = [fold(t.name_de), fold(t.name_en)]
    if any(n.startswith(q) for n in names):
        return 0
    if any(q in n for n in names):
        return 1
    if any(q in fold(x) for x in [*item_tag_names(t), *(t.aliases or [])]):
        return 2
    return 3


@api.get("/types")
def list_types():
    """The catalog: every type with how many products it has and how much is at home.

    `q` searches the German and English names and the household's tags; `tag` lists the items with that
    tag (any case). Hidden starter types come only with `hidden=1`.
    """
    q = fold(request.args.get("q") or "")
    tag = (request.args.get("tag") or "").strip().casefold()
    with db().session() as s:
        stmt = select(ItemType).order_by(ItemType.category, ItemType.name_de)
        if not request.args.get("hidden"):
            stmt = stmt.where(ItemType.hidden.is_(False))
        found = list(s.scalars(stmt))
        # JSON text differs between databases (and escapes umlauts), so tags and aliases are matched here.
        if q:
            names = [(t, _rank(t, q)) for t in found]
            found = [t for t, r in sorted(names, key=lambda x: x[1]) if r < 3]
        if tag:
            found = [t for t in found if tag in {x.casefold() for x in item_tag_names(t)}]
        stock = _stock_by_type(s)
        return jsonify([serialize.item_type(t, stock.get(t.id, 0)) for t in found])


@api.post("/types")
def create_type():
    data = body(schemas.TypeIn)
    with db().session() as s:
        _check_list(s, data.list_id)
        fields = data.model_dump()
        fields["name_en"] = fields["name_en"] or fields["name_de"]
        if services.type_by_name(s, fields["name_de"]) or services.type_by_name(s, fields["name_en"]):
            raise ApiError(409, "exists", "An item with this name already exists")
        t = ItemType(**fields)
        s.add(t)
        s.flush()
        if "category" not in data.model_fields_set:
            similar_item.place(s, t)
        return jsonify(serialize.item_type(t, 0)), 201


@api.get("/types/<int:tid>")
def get_type(tid: int):
    with db().session() as s:
        t = s.get(ItemType, tid) or _raise(not_found("Item type"))
        return jsonify(serialize.item_type(t, products=True))


@api.patch("/types/<int:tid>")
def update_type(tid: int):
    data = body(schemas.TypePatch)
    with db().session() as s:
        t = s.get(ItemType, tid) or _raise(not_found("Item type"))
        fields = data.model_dump(exclude_unset=True)
        if "list_id" in fields:
            _check_list(s, fields["list_id"])
        if fields.get("preferred_product_id") is not None:
            p = s.get(Product, fields["preferred_product_id"]) or _raise(not_found("Product"))
            if p.type_id != t.id:
                raise ApiError(422, "invalid", "The usual product must belong to this item")
        services.edit_type(t, fields, ("list_id", "preferred_product_id", "subcategory", "icon", "colour", "form"))
        s.flush()
        return jsonify(serialize.item_type(t, products=True))


@api.delete("/types/<int:tid>")
def delete_type(tid: int):
    """A household's own type is deleted; a starter type is hidden, so updates don't bring it back.

    Its products stay, without a type.
    """
    with db().session() as s:
        t = s.get(ItemType, tid) or _raise(not_found("Item type"))
        if t.key:
            t.hidden = True
            for p in t.products:
                p.type_id = None
        else:
            s.delete(t)
        return "", 204


@api.get("/types/custom/export")
def export_custom_types():
    """The household's own items in the starter catalog's format, most listed first (owner only).

    For folding good ones back into fooddex/catalog.json. `seen_off_categories` are the most specific
    Open Food Facts categories of the products grouped under each, as a hint for its off_tags.
    """
    if g.user["role"] != "owner":
        raise ApiError(403, "forbidden", "Only the owner can export")
    with db().session() as s:
        out = []
        q = select(ItemType).where(ItemType.key.is_(None)).order_by(ItemType.times_listed.desc(), ItemType.name_de)
        for t in s.scalars(q):
            seen = sorted({p.off_categories[-1] for p in t.products if p.off_categories})
            out.append(
                {
                    "key": _slug(t.name_en) or _slug(t.name_de),
                    "en": t.name_en,
                    "de": t.name_de,
                    "category": t.category,
                    "icon": t.icon,
                    "colour": t.colour,
                    "form": t.form,
                    "off_tags": list(t.off_tags or []),
                    "seen_off_categories": seen,
                    "product_count": len(t.products),
                    "times_listed": t.times_listed,
                    "hidden": t.hidden,
                }
            )
        return jsonify({"items": out})


def _slug(name: str) -> str:
    """ "Rivella rot" -> "rivella_rot", like the starter keys. Umlauts become ae, oe, ue."""
    n = name.lower().translate(str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"}))
    return re.sub(r"[^a-z0-9]+", "_", n).strip("_")[:60]


@api.get("/types/suggestions")
def type_suggestions():
    """For each product without a type, the type it most likely belongs to (catalog: group in one go)."""
    with db().session() as s:
        out = []
        for p in s.scalars(select(Product).where(Product.type_id.is_(None)).order_by(Product.name)):
            if t := services.suggest_type(s, p.off_categories or [], p.name):
                out.append({"product": serialize.product(p), "type": serialize.item_type(t)})
        return jsonify(out)


@api.post("/types/assign")
def assign_types():
    data = body(schemas.TypeAssign)
    with db().session() as s:
        done = []
        for a in data.assignments:
            p = s.get(Product, a.product_id) or _raise(not_found("Product"))
            if a.type_id is not None:
                s.get(ItemType, a.type_id) or _raise(not_found("Item type"))
            services.set_type(p, a.type_id)
            services.follow_type_category(s, p, False)
            done.append(p)
        s.flush()
        return jsonify([serialize.product(p) for p in done])


def _check_list(s, list_id: int | None) -> None:
    if list_id is not None and not s.get(ShoppingList, list_id):
        raise not_found("List")
