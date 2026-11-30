import secrets
from datetime import UTC, datetime

from flask import jsonify, request
from pydantic import BaseModel, Field
from sqlalchemy import case, func, select

from fooddex import history, off_builtin, off_cache, schemas, serialize, services
from fooddex.api import api, body, db, settings
from fooddex.errors import ApiError, not_found
from fooddex.models import ItemType, Place, Product, StockItem


def _place_counts(s) -> dict[int, tuple[int, int]]:
    from datetime import date, timedelta

    limit = date.today() + timedelta(days=settings().use_soon_days)
    rows = s.execute(
        select(
            StockItem.place_id,
            func.count(StockItem.id),
            func.sum(case(((StockItem.expires_on <= limit) & (StockItem.quantity > 0), 1), else_=0)),
        ).group_by(StockItem.place_id)
    )
    return {pid: (n, int(soon or 0)) for pid, n, soon in rows}


# Places and boxes


@api.get("/places")
def list_places():
    with db().session() as s:
        counts = _place_counts(s)
        places = s.scalars(select(Place).order_by(Place.position, Place.id))
        return jsonify([serialize.place(p, counts) for p in places])


@api.post("/places")
def create_place():
    data = body(schemas.PlaceIn)
    with db().session() as s:
        if data.parent_id and not s.get(Place, data.parent_id):
            raise not_found("Parent place")
        p = Place(**data.model_dump())
        s.add(p)
        s.flush()
        return jsonify(serialize.place(p)), 201


@api.get("/places/<int:pid>")
def get_place(pid: int):
    with db().session() as s:
        p = s.get(Place, pid) or _raise(not_found("Place"))
        items = s.scalars(select(StockItem).where(StockItem.place_id == pid).order_by(StockItem.expires_on))
        return jsonify(serialize.place(p, _place_counts(s)) | {"stock": [serialize.stock(i) for i in items]})


# Printed labels carry a link (https://server/l/k7m2x9qp), so any phone camera opens the box.
LABEL_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz"


def label_code(raw: str | None) -> str | None:
    """The code inside a scanned label: the last part of a printed label's link, or the text as it is."""
    if raw is None:
        return None
    raw = raw.strip()
    return raw.rstrip("/").rsplit("/l/", 1)[-1] if "/l/" in raw else raw


def _new_label_code(s) -> str:
    while True:
        code = "".join(secrets.choice(LABEL_ALPHABET) for _ in range(8))
        if not s.scalar(select(Place.id).where(Place.label_code == code)):
            return code


@api.get("/places/by-label/<path:code>")
def place_by_label(code: str):
    """A scanned QR code or NFC tag opens its box."""
    with db().session() as s:
        p = s.scalar(select(Place).where(Place.label_code == label_code(code))) or _raise(not_found("Label"))
        return get_place(p.id)


class LabelsIn(BaseModel):
    place_ids: list[int] = Field(min_length=1, max_length=500)


@api.post("/places/labels")
def make_labels():
    """Places and boxes to print labels for: the ones without a code get a new one, the others keep theirs."""
    data = body(LabelsIn)
    with db().session() as s:
        counts = _place_counts(s)
        out = []
        for pid in data.place_ids:
            p = s.get(Place, pid) or _raise(not_found("Place"))
            if not p.label_code:
                p.label_code = _new_label_code(s)
                s.flush()
            out.append(serialize.place(p, counts))
        return jsonify(out)


@api.patch("/places/<int:pid>")
def update_place(pid: int):
    data = body(schemas.PlacePatch)
    with db().session() as s:
        p = s.get(Place, pid) or _raise(not_found("Place"))
        for k, v in data.model_dump(exclude_unset=True).items():
            setattr(p, k, label_code(v) if k == "label_code" else v)
        return jsonify(serialize.place(p, _place_counts(s)))


@api.post("/places/<int:pid>/checked")
def mark_checked(pid: int):
    """Stock check done: the reminder starts again from now."""
    with db().session() as s:
        p = s.get(Place, pid) or _raise(not_found("Place"))
        p.last_checked_at = datetime.now(UTC)
        return jsonify(serialize.place(p, _place_counts(s)))


@api.delete("/places/<int:pid>")
def delete_place(pid: int):
    with db().session() as s:
        p = s.get(Place, pid) or _raise(not_found("Place"))
        s.delete(p)
        return "", 204


# Products


@api.get("/products")
def list_products():
    """Search by name, brand or item name. `type_id` lists one type's products; `untyped=1` the ones without a type."""
    q = (request.args.get("q") or "").strip()
    with db().session() as s:
        stmt = select(Product).order_by(Product.name)
        if q:
            like = f"%{q}%"
            # "milk" finds every product of the item Milk, whatever its own name says.
            of_type = select(ItemType.id).where(ItemType.name_en.ilike(like) | ItemType.name_de.ilike(like))
            stmt = stmt.where(Product.name.ilike(like) | Product.brand.ilike(like) | Product.type_id.in_(of_type))
        if tid := request.args.get("type_id", type=int):
            stmt = stmt.where(Product.type_id == tid)
        if request.args.get("untyped"):
            stmt = stmt.where(Product.type_id.is_(None))
        # A search answers the add bar (few); without one it is the whole catalog.
        return jsonify([serialize.product(p) for p in s.scalars(stmt.limit(200 if q else 1000))])


def _check_type(s, type_id: int | None) -> None:
    if type_id is not None and not s.get(ItemType, type_id):
        raise not_found("Item type")


@api.post("/products")
def create_product():
    """Without a type_id, the most likely type is filled in (see services.suggest_type); null keeps none."""
    data = body(schemas.ProductIn)
    with db().session() as s:
        if data.barcode and s.scalar(select(Product).where(Product.barcode == data.barcode)):
            raise ApiError(409, "exists", "A product with this barcode already exists")
        _check_type(s, data.type_id)
        fields = schemas.without_unset_details(data.model_dump(exclude={"type_id"}))
        p = Product(**fields)
        s.add(p)
        keep = data.model_fields_set
        if "type_id" in keep:
            services.set_type(p, data.type_id, keep)
        elif t := services.suggest_type(s, [], p.name):
            services.set_type(p, t.id, keep)
        services.follow_type_category(s, p, "category" in keep)
        s.flush()
        return jsonify(serialize.product(p)), 201


@api.get("/products/<int:pid>")
def get_product(pid: int):
    with db().session() as s:
        p = s.get(Product, pid) or _raise(not_found("Product"))
        return jsonify(serialize.product(p))


@api.patch("/products/<int:pid>")
def update_product(pid: int):
    data = body(schemas.ProductPatch)
    with db().session() as s:
        p = s.get(Product, pid) or _raise(not_found("Product"))
        fields = schemas.without_unset_details(data.model_dump(exclude_unset=True))
        if "type_id" in fields:
            _check_type(s, fields["type_id"])
            services.set_type(p, fields.pop("type_id"), set(fields))
        for k, v in fields.items():
            setattr(p, k, v)
        services.follow_type_category(s, p, "category" in fields)
        s.flush()
        s.refresh(p)
        return jsonify(serialize.product(p))


@api.get("/products/barcode/<code>")
def product_by_barcode(code: str):
    """Known barcode: our product. Unknown: the built-in Open Food Facts data, else Open Food Facts online."""
    if not code.isdigit() or not 8 <= len(code) <= 14:
        raise ApiError(422, "invalid", "A barcode has 8 to 14 digits")
    with db().session() as s:
        p = s.scalar(select(Product).where(Product.barcode == code))
        if p:
            return jsonify(serialize.product(p) | {"found": "local"})
        cfg = settings()
        info = off_builtin.lookup(code) if cfg.off_builtin else None
        if not info and cfg.off_enabled:
            info = off_cache.lookup(s, cfg.off_base_url, code)
        if not info:
            return jsonify({"found": None, "barcode": code}), 404
        p = Product(barcode=code, source="off", **info)
        s.add(p)
        if t := services.suggest_type(s, p.off_categories, p.name):
            services.set_type(p, t.id)
            p.category = t.category
        s.flush()
        # Scanned for the first time and known to Open Food Facts: it goes into the history straight away.
        history.entry(s, p)
        s.refresh(p)
        return jsonify(serialize.product(p) | {"found": "open_food_facts"})


# Stock


@api.get("/stock")
def list_stock():
    with db().session() as s:
        stmt = select(StockItem).order_by(StockItem.expires_on.is_(None), StockItem.expires_on)
        if pid := request.args.get("place_id", type=int):
            stmt = stmt.where(StockItem.place_id == pid)
        if prod := request.args.get("product_id", type=int):
            stmt = stmt.where(StockItem.product_id == prod)
        return jsonify([serialize.stock(i) for i in s.scalars(stmt)])


@api.post("/stock")
def add_stock():
    """Scan and add: same product, place and expiry tops up the batch."""
    data = body(schemas.StockIn)
    with db().session() as s:
        s.get(Product, data.product_id) or _raise(not_found("Product"))
        s.get(Place, data.place_id) or _raise(not_found("Place"))
        item, _ = services.add_stock(s, **data.model_dump())
        s.refresh(item)
        return jsonify(serialize.stock(item)), 201


@api.post("/stock/<int:sid>/use")
def use_stock(sid: int):
    data = body(schemas.StockUse)
    with db().session() as s:
        item = s.get(StockItem, sid) or _raise(not_found("Stock item"))
        left, added = services.use(s, item, data.amount)
        return jsonify(
            {
                "left": left,
                "added_to_list": serialize.entry(added) if added else None,
                # Well rated but not put on the list by a rule: the app offers to.
                "suggest": services.suggest_listing(s, item.product, left, added),
            }
        )


@api.delete("/stock/<int:sid>")
def delete_stock(sid: int):
    """Remove a batch from its place (thrown away, or a used-up row nobody wants to keep)."""
    with db().session() as s:
        item = s.get(StockItem, sid) or _raise(not_found("Stock item"))
        s.delete(item)
        return "", 204


@api.post("/stock/<int:sid>/move")
def move_stock(sid: int):
    data = body(schemas.StockMove)
    with db().session() as s:
        item = s.get(StockItem, sid) or _raise(not_found("Stock item"))
        s.get(Place, data.place_id) or _raise(not_found("Place"))
        item.place_id = data.place_id
        s.flush()
        s.refresh(item)
        return jsonify(serialize.stock(item))


@api.patch("/stock/<int:sid>")
def update_stock(sid: int):
    """Package size and how full the open one is ("spices almost empty")."""
    data = body(schemas.StockPatch)
    with db().session() as s:
        item = s.get(StockItem, sid) or _raise(not_found("Stock item"))
        fields = data.model_dump(exclude_unset=True)
        services.update_stock(item, fields)
        s.flush()
        if "fill_percent" in fields:
            services.restock(s, item.product)  # "below 20 %" puts it on the list (#92)
        s.refresh(item)
        return jsonify(serialize.stock(item))


@api.post("/stock/<int:sid>/merge")
def merge_stock(sid: int):
    """Two open packages of the same thing become one ("pour the old paprika into the new jar")."""
    data = body(schemas.StockMerge)
    with db().session() as s:
        into = s.get(StockItem, sid) or _raise(not_found("Stock item"))
        source = s.get(StockItem, data.from_id) or _raise(not_found("Stock item"))
        services.check_merge(into, source)
        added = services.merge_open(s, into, source)
        s.flush()
        s.refresh(into)
        return jsonify({"stock": serialize.stock(into), "added_to_list": serialize.entry(added) if added else None})


@api.get("/overview")
def overview():
    """Everything the home screen shows in one call."""
    with db().session() as s:
        soon = services.use_soon(s, settings().use_soon_days)
        low = [
            p
            for p in s.scalars(select(Product).where(Product.min_stock > 0))
            if sum(i.quantity for i in p.stock) <= p.min_stock
        ]
        from fooddex.models import ListEntry

        return jsonify(
            {
                "item_count": s.scalar(select(func.count(StockItem.id))) or 0,
                "use_soon": [serialize.stock(i) for i in soon],
                "low_stock": [serialize.product(p) for p in low],
                "open_list_entries": s.scalar(select(func.count(ListEntry.id)).where(ListEntry.done.is_(False))) or 0,
                # The same thing open more than once, emptiest first, so it can be merged.
                "open_twice": [[serialize.stock(i) for i in g] for g in services.open_twice(s)],
                # Used up but kept in their place (at 0), and whether they are on a list yet.
                "used_up": [
                    serialize.stock(i) | {"on_list": services.on_list(s, i.product)} for i in services.used_up(s)
                ],
                # Starred items and products: how many are at home, and whether they are on a list.
                "favourites": services.favourites(s),
            }
        )


def _raise(e: Exception):
    raise e
