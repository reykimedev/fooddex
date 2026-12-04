"""Store manager: chains, branches, aisles in walking order, and items placed in an aisle."""

from flask import jsonify
from sqlalchemy import select

from fooddex import schemas, serialize, services
from fooddex.api import api, body, db
from fooddex.api.inventory import _raise
from fooddex.errors import ApiError, not_found
from fooddex.models import Aisle, ItemPlacement, Store, StoreChain


def _owner(s, chain_id: int | None, store_id: int | None) -> tuple[int | None, int | None]:
    """Aisles and placements belong to exactly one chain or one branch."""
    if (chain_id is None) == (store_id is None):
        raise ApiError(422, "invalid", "Give either chain_id or store_id")
    if chain_id is not None:
        s.get(StoreChain, chain_id) or _raise(not_found("Chain"))
    else:
        st = s.get(Store, store_id) or _raise(not_found("Store"))
        if st.chain_id is not None and not st.own_aisles:
            raise ApiError(409, "inherits", "This branch uses its chain's aisles. Customise it first.")
    return chain_id, store_id


def _owner_filter(model, chain_id, store_id):
    return model.chain_id == chain_id if chain_id is not None else model.store_id == store_id


def _take_categories(s, aisle: Aisle, categories: list[str]) -> None:
    """A category sits in one aisle per store: moving it here removes it from the others."""
    cats = list(dict.fromkeys(c.strip() for c in categories if c.strip()))
    for other in s.scalars(
        select(Aisle).where(_owner_filter(Aisle, aisle.chain_id, aisle.store_id), Aisle.id != aisle.id)
    ):
        if set(other.categories or []) & set(cats):
            other.categories = [c for c in other.categories if c not in cats]
    aisle.categories = cats


def _take_tags(s, aisle: Aisle, tags: list[str]) -> None:
    """Like categories, a tag sits in one aisle per store (any case): moving it here removes it from the others."""
    kept: list[str] = []
    keys: set[str] = set()
    for t in (t.strip() for t in tags):
        if t and t.casefold() not in keys:
            kept.append(t)
            keys.add(t.casefold())
    for other in s.scalars(
        select(Aisle).where(_owner_filter(Aisle, aisle.chain_id, aisle.store_id), Aisle.id != aisle.id)
    ):
        if any(t.casefold() in keys for t in other.tags or []):
            other.tags = [t for t in other.tags if t.casefold() not in keys]
    aisle.tags = kept


# Chains and branches


@api.get("/chains")
def all_chains():
    with db().session() as s:
        chains = s.scalars(select(StoreChain).order_by(StoreChain.name))
        loose = s.scalars(select(Store).where(Store.chain_id.is_(None)).order_by(Store.name))
        return jsonify(
            {"chains": [serialize.chain(c) for c in chains], "stores": [serialize.store(st) for st in loose]}
        )


@api.post("/chains/builtin")
def restore_builtin():
    """Add back the built-in Swiss chains (and their brands) this household deleted or never got."""
    from fooddex.builtin_stores import restore_builtin_chains

    with db().session() as s:
        return jsonify({"added": restore_builtin_chains(s)})


@api.post("/chains")
def create_chain():
    data = body(schemas.ChainIn)
    with db().session() as s:
        if s.scalar(select(StoreChain).where(StoreChain.name == data.name)):
            raise ApiError(409, "exists", "A chain with this name exists")
        c = StoreChain(**data.model_dump())
        s.add(c)
        s.flush()
        return jsonify(serialize.chain(c)), 201


@api.patch("/chains/<int:cid>")
def update_chain(cid: int):
    data = body(schemas.ChainPatch)
    with db().session() as s:
        c = s.get(StoreChain, cid) or _raise(not_found("Chain"))
        for k, v in data.model_dump(exclude_unset=True).items():
            setattr(c, k, v)
        return jsonify(serialize.chain(c))


@api.delete("/chains/<int:cid>")
def delete_chain(cid: int):
    with db().session() as s:
        s.delete(s.get(StoreChain, cid) or _raise(not_found("Chain")))
        return "", 204


@api.post("/stores")
def create_store():
    """A branch of a chain, or a store on its own (the bakery round the corner)."""
    data = body(schemas.StoreIn)
    with db().session() as s:
        if data.chain_id is not None:
            s.get(StoreChain, data.chain_id) or _raise(not_found("Chain"))
        st = Store(**data.model_dump())
        s.add(st)
        s.flush()
        s.refresh(st)
        return jsonify(serialize.store(st)), 201


@api.get("/stores/<int:sid>")
def get_store(sid: int):
    """A branch as the shopping list sees it: effective aisles and placements, and where they come from."""
    with db().session() as s:
        st = s.get(Store, sid) or _raise(not_found("Store"))
        own = s.scalars(select(ItemPlacement).where(ItemPlacement.store_id == sid))
        inherited = s.scalars(select(ItemPlacement).where(ItemPlacement.chain_id == st.chain_id)) if st.chain_id else []
        return jsonify(
            serialize.store(st)
            | {
                "aisles": [serialize.aisle(a) for a in services.store_aisles(s, st)],
                "aisles_from": "store" if st.own_aisles or st.chain_id is None else "chain",
                "placements": [serialize.placement(p) for p in own],
                "chain_placements": [serialize.placement(p) for p in inherited],
            }
        )


@api.patch("/stores/<int:sid>")
def update_store(sid: int):
    data = body(schemas.StorePatch)
    with db().session() as s:
        st = s.get(Store, sid) or _raise(not_found("Store"))
        for k, v in data.model_dump(exclude_unset=True).items():
            setattr(st, k, v)
        return jsonify(serialize.store(st))


@api.delete("/stores/<int:sid>")
def delete_store(sid: int):
    with db().session() as s:
        s.delete(s.get(Store, sid) or _raise(not_found("Store")))
        return "", 204


@api.get("/chains/<int:cid>/aisles")
def chain_aisles(cid: int):
    with db().session() as s:
        s.get(StoreChain, cid) or _raise(not_found("Chain"))
        aisles = s.scalars(select(Aisle).where(Aisle.chain_id == cid).order_by(Aisle.position, Aisle.id))
        placements = s.scalars(select(ItemPlacement).where(ItemPlacement.chain_id == cid))
        return jsonify(
            {"aisles": [serialize.aisle(a) for a in aisles], "placements": [serialize.placement(p) for p in placements]}
        )


@api.post("/stores/<int:sid>/customise")
def customise_store(sid: int):
    """Give a branch its own aisles, starting as a copy of the chain's. Chain item placements still apply."""
    with db().session() as s:
        st = s.get(Store, sid) or _raise(not_found("Store"))
        if st.own_aisles or st.chain_id is None:
            return get_store(sid)
        for a in services.store_aisles(s, st):
            s.add(
                Aisle(
                    store_id=st.id,
                    name=a.name,
                    position=a.position,
                    categories=list(a.categories or []),
                    tags=list(a.tags or []),
                )
            )
        st.own_aisles = True
    return get_store(sid)


@api.post("/stores/<int:sid>/inherit")
def inherit_store(sid: int):
    """Back to the chain's aisles: the branch's own aisles are removed, its item placements kept."""
    with db().session() as s:
        st = s.get(Store, sid) or _raise(not_found("Store"))
        if st.chain_id is None:
            raise ApiError(409, "no_chain", "This store has no chain to follow")
        for a in s.scalars(select(Aisle).where(Aisle.store_id == sid)):
            s.delete(a)
        st.own_aisles = False
    return get_store(sid)


# Aisles


@api.post("/aisles")
def create_aisle():
    data = body(schemas.AisleIn)
    with db().session() as s:
        chain_id, store_id = _owner(s, data.chain_id, data.store_id)
        last = s.scalars(select(Aisle.position).where(_owner_filter(Aisle, chain_id, store_id))).all()
        a = Aisle(chain_id=chain_id, store_id=store_id, name=data.name, position=max(last, default=-1) + 1)
        s.add(a)
        s.flush()
        _take_categories(s, a, data.categories)
        _take_tags(s, a, data.tags)
        return jsonify(serialize.aisle(a)), 201


@api.patch("/aisles/<int:aid>")
def update_aisle(aid: int):
    data = body(schemas.AislePatch)
    with db().session() as s:
        a = s.get(Aisle, aid) or _raise(not_found("Aisle"))
        if data.name is not None:
            a.name = data.name
        if data.categories is not None:
            _take_categories(s, a, data.categories)
        if data.tags is not None:
            _take_tags(s, a, data.tags)
        return jsonify(serialize.aisle(a))


@api.delete("/aisles/<int:aid>")
def delete_aisle(aid: int):
    with db().session() as s:
        s.delete(s.get(Aisle, aid) or _raise(not_found("Aisle")))
        return "", 204


@api.put("/aisles/order")
def order_aisles():
    """Drag and drop: the new walking order. All aisles must belong to the same chain or branch."""
    data = body(schemas.AisleOrder)
    with db().session() as s:
        aisles = [s.get(Aisle, i) or _raise(not_found("Aisle")) for i in data.aisle_ids]
        if len({(a.chain_id, a.store_id) for a in aisles}) != 1:
            raise ApiError(422, "invalid", "Aisles from different stores")
        for pos, a in enumerate(aisles):
            a.position = pos
        return jsonify([serialize.aisle(a) for a in aisles])


# Items placed in an aisle


@api.put("/placements")
def place_item():
    """Put one item in an aisle for a chain or one branch, apart from its category."""
    data = body(schemas.PlacementIn)
    with db().session() as s:
        if (data.chain_id is None) == (data.store_id is None):
            raise ApiError(422, "invalid", "Give either chain_id or store_id")
        if data.chain_id is not None:
            s.get(StoreChain, data.chain_id) or _raise(not_found("Chain"))
        else:
            s.get(Store, data.store_id) or _raise(not_found("Store"))
        key = services.item_key(data.item)
        p = s.scalar(
            select(ItemPlacement).where(
                _owner_filter(ItemPlacement, data.chain_id, data.store_id), ItemPlacement.item == key
            )
        )
        if p:
            p.aisle_name = data.aisle_name
        else:
            p = ItemPlacement(chain_id=data.chain_id, store_id=data.store_id, item=key, aisle_name=data.aisle_name)
            s.add(p)
        s.flush()
        return jsonify(serialize.placement(p))


@api.delete("/placements/<int:pid>")
def unplace_item(pid: int):
    with db().session() as s:
        s.delete(s.get(ItemPlacement, pid) or _raise(not_found("Placement")))
        return "", 204
