"""Where items are sold: brands and the chains they're sold at, store rules, "where to get it",
what a chain or branch alone has, and the address search for branches (fooddex.availability)."""

from flask import jsonify, request
from sqlalchemy import func, select

from fooddex import availability, geocode, schemas, serialize
from fooddex.api import api, body, db, settings
from fooddex.api.inventory import _raise
from fooddex.errors import ApiError, not_found
from fooddex.models import Brand, ItemType, ListEntry, Product, Store, StoreChain, StoreRule


def _brand_chains(s, brand_id: int) -> list[int]:
    return sorted(
        r.chain_id
        for r in s.scalars(select(StoreRule).where(StoreRule.brand_id == brand_id, StoreRule.kind == "only"))
        if r.chain_id is not None
    )


# Brands


@api.get("/brands")
def all_brands():
    with db().session() as s:
        only = {}
        for r in s.scalars(select(StoreRule).where(StoreRule.brand_id.is_not(None), StoreRule.kind == "only")):
            if r.chain_id is not None:
                only.setdefault(r.brand_id, []).append(r.chain_id)
        brands = s.scalars(select(Brand).order_by(func.lower(Brand.name)))
        return jsonify([serialize.brand(b, sorted(only.get(b.id, []))) for b in brands])


@api.post("/brands")
def create_brand():
    data = body(schemas.BrandIn)
    with db().session() as s:
        if s.scalar(select(Brand).where(func.lower(Brand.name) == data.name.lower())):
            raise ApiError(409, "exists", "A brand with this name exists")
        b = Brand(name=data.name, off_tag=data.off_tag)
        s.add(b)
        s.flush()
        return jsonify(serialize.brand(b, [])), 201


@api.patch("/brands/<int:bid>")
def update_brand(bid: int):
    """Rename, or set the chains its products are sold at ([] = anywhere)."""
    data = body(schemas.BrandPatch)
    with db().session() as s:
        b = s.get(Brand, bid) or _raise(not_found("Brand"))
        if data.name is not None:
            b.name = data.name
        if data.chain_ids is not None:
            want = set(data.chain_ids)
            for cid in want:
                s.get(StoreChain, cid) or _raise(not_found("Chain"))
            for r in s.scalars(select(StoreRule).where(StoreRule.brand_id == bid, StoreRule.kind == "only")):
                if r.store_id is None and r.chain_id not in want:
                    s.delete(r)
                else:
                    want.discard(r.chain_id)  # type: ignore[arg-type]
            for cid in sorted(want):
                s.add(StoreRule(chain_id=cid, kind="only", brand_id=bid))
        s.flush()
        return jsonify(serialize.brand(b, _brand_chains(s, bid)))


@api.delete("/brands/<int:bid>")
def delete_brand(bid: int):
    with db().session() as s:
        s.delete(s.get(Brand, bid) or _raise(not_found("Brand")))
        return "", 204


# Store rules


@api.get("/rules")
def list_rules():
    """Rules of one chain (?chain_id) or branch (?store_id), or about one product (?product_id)."""
    with db().session() as s:
        q = select(StoreRule).order_by(StoreRule.id)
        for arg, col in (("chain_id", StoreRule.chain_id), ("store_id", StoreRule.store_id)):
            if (v := request.args.get(arg, type=int)) is not None:
                q = q.where(col == v)
        if (pid := request.args.get("product_id", type=int)) is not None:
            q = q.where(StoreRule.product_id == pid)
        return jsonify([serialize.rule(r) for r in s.scalars(q)])


@api.post("/rules")
def create_rule():
    data = body(schemas.RuleIn)
    with db().session() as s:
        for model, v in (
            (StoreChain, data.chain_id),
            (Store, data.store_id),
            (Brand, data.brand_id),
            (Product, data.product_id),
            (ItemType, data.type_id),
        ):
            if v is not None:
                s.get(model, v) or _raise(not_found(model.__name__))
        fields = data.model_dump()
        if fields["item"]:
            fields["item"] = availability.item_key(fields["item"])
        r = StoreRule(**fields)
        availability.check_rule(r)
        s.add(r)
        s.flush()
        return jsonify(serialize.rule(r)), 201


@api.delete("/rules/<int:rid>")
def delete_rule(rid: int):
    with db().session() as s:
        s.delete(s.get(StoreRule, rid) or _raise(not_found("Rule")))
        return "", 204


# Where to get it, and what only one place has


@api.get("/entries/<int:eid>/where")
def entry_where(eid: int):
    """Branches it was bought at, the chains its rules name, and where Open Food Facts users saw it."""
    with db().session() as s:
        e = s.get(ListEntry, eid) or _raise(not_found("Entry"))
        here = s.get(Store, sid) if (sid := request.args.get("store_id", type=int)) else None
        return jsonify(availability.suggestions(s, e, here))


def _only_here(s, chain_id: int | None, store_id: int | None) -> list[dict]:
    places = []
    if chain_id is not None:
        places.append(StoreRule.chain_id == chain_id)
    if store_id is not None:
        places.append(StoreRule.store_id == store_id)
    cond = places[0] if len(places) == 1 else places[0] | places[1]
    out: list[dict] = []
    for r in s.scalars(select(StoreRule).where(StoreRule.kind == "only", cond)):
        if r.brand_id is not None:
            out.append({"kind": "brand", "id": r.brand_id, "name": s.get(Brand, r.brand_id).name, "rule_id": r.id})
        elif r.product_id is not None:
            p = s.get(Product, r.product_id)
            out.append({"kind": "product", "id": p.id, "name": p.name, "brand": p.brand, "rule_id": r.id})
        elif r.type_id is not None:
            t = s.get(ItemType, r.type_id)
            out.append({"kind": "type", "id": t.id, "name": t.name_de or t.name_en, "rule_id": r.id})
        elif r.item is not None:
            out.append({"kind": "item", "id": None, "name": r.item, "rule_id": r.id})
        out[-1]["at"] = "store" if r.store_id is not None else "chain"
    if chain_id is not None:
        for e in s.scalars(select(ListEntry).where(ListEntry.chain_id == chain_id, ListEntry.done.is_(False))):
            out.append({"kind": "entry", "id": e.id, "name": e.name, "rule_id": None, "at": "chain"})
    return sorted(out, key=lambda x: (x["kind"] != "brand", x["name"].lower()))


@api.get("/chains/<int:cid>/only")
def chain_only(cid: int):
    """What only this chain has: its own brands, products and items, and list entries marked "only at"."""
    with db().session() as s:
        s.get(StoreChain, cid) or _raise(not_found("Chain"))
        return jsonify(_only_here(s, cid, None))


@api.get("/stores/<int:sid>/only")
def store_only(sid: int):
    """What only this branch has, plus what only its chain has ("at": chain)."""
    with db().session() as s:
        st = s.get(Store, sid) or _raise(not_found("Store"))
        return jsonify(_only_here(s, st.chain_id, st.id))


@api.get("/stores/<int:sid>/rules")
def store_rules(sid: int):
    """The branch's own rules and the ones it follows from its chain (marked "from": chain)."""
    with db().session() as s:
        st = s.get(Store, sid) or _raise(not_found("Store"))
        own = [
            serialize.rule(r) | {"from": "store"} for r in s.scalars(select(StoreRule).where(StoreRule.store_id == sid))
        ]
        inherited = []
        if st.chain_id is not None:
            inherited = [
                serialize.rule(r) | {"from": "chain"}
                for r in s.scalars(select(StoreRule).where(StoreRule.chain_id == st.chain_id))
            ]
        return jsonify(inherited + own)


# Address search


@api.get("/geocode")
def address_search():
    q = (request.args.get("q") or "").strip()
    if not 3 <= len(q) <= 200:
        raise ApiError(422, "invalid", "Type 3 to 200 characters")
    cfg = settings()
    if not cfg.geocode_enabled:
        return jsonify({"enabled": False, "results": []})
    return jsonify({"enabled": True, "results": geocode.search(cfg.geocode_base_url, q)})
