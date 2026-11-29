from flask import jsonify, request
from sqlalchemy import select

from fooddex import schemas, serialize, services
from fooddex.api import api, body, db
from fooddex.api.inventory import _raise
from fooddex.errors import not_found
from fooddex.models import ListEntry, ShoppingList, Store


@api.get("/lists")
def all_lists():
    with db().session() as s:
        services.default_list(s)
        lists = s.scalars(select(ShoppingList).order_by(ShoppingList.position, ShoppingList.id))
        return jsonify([serialize.shopping_list(sl) for sl in lists])


@api.post("/lists")
def create_list():
    data = body(schemas.ListIn)
    with db().session() as s:
        n = len(s.scalars(select(ShoppingList.id)).all())
        sl = ShoppingList(name=data.name, position=n)
        s.add(sl)
        s.flush()
        return jsonify(serialize.shopping_list(sl)), 201


@api.delete("/lists/<int:lid>")
def delete_list(lid: int):
    with db().session() as s:
        sl = s.get(ShoppingList, lid) or _raise(not_found("List"))
        s.delete(sl)
        return "", 204


@api.get("/lists/<int:lid>")
def get_list(lid: int):
    """The list grouped by aisle in the walking order of the chosen store."""
    with db().session() as s:
        sl = s.get(ShoppingList, lid) or _raise(not_found("List"))
        store_id = request.args.get("store_id", type=int)
        store = next((st for st in sl.stores if st.id == store_id), sl.stores[0] if sl.stores else None)
        groups = services.sorted_entries(list(sl.entries), store)
        return jsonify(
            serialize.shopping_list(sl)
            | {
                "store": serialize.store(store) if store else None,
                "stores": [serialize.store(st) for st in sl.stores],
                "groups": [
                    {"category": g["category"], "entries": [serialize.entry(e) for e in g["entries"]]} for g in groups
                ],
            }
        )


@api.post("/lists/<int:lid>/entries")
def add_entry(lid: int):
    data = body(schemas.EntryIn)
    with db().session() as s:
        s.get(ShoppingList, lid) or _raise(not_found("List"))
        e = ListEntry(list_id=lid, **data.model_dump())
        s.add(e)
        s.flush()
        return jsonify(serialize.entry(e)), 201


@api.patch("/entries/<int:eid>")
def update_entry(eid: int):
    data = body(schemas.EntryPatch)
    with db().session() as s:
        e = s.get(ListEntry, eid) or _raise(not_found("Entry"))
        for k, v in data.model_dump(exclude_unset=True).items():
            setattr(e, k, v)
        return jsonify(serialize.entry(e))


@api.delete("/entries/<int:eid>")
def delete_entry(eid: int):
    with db().session() as s:
        e = s.get(ListEntry, eid) or _raise(not_found("Entry"))
        s.delete(e)
        return "", 204


@api.post("/lists/<int:lid>/clear-done")
def clear_done(lid: int):
    with db().session() as s:
        sl = s.get(ShoppingList, lid) or _raise(not_found("List"))
        for e in [e for e in sl.entries if e.done]:
            s.delete(e)
        return "", 204


@api.post("/lists/<int:lid>/stores")
def add_store(lid: int):
    data = body(schemas.StoreIn)
    with db().session() as s:
        s.get(ShoppingList, lid) or _raise(not_found("List"))
        st = Store(list_id=lid, **data.model_dump())
        s.add(st)
        s.flush()
        return jsonify(serialize.store(st)), 201


@api.put("/stores/<int:sid>/order")
def set_order(sid: int):
    """Drag-and-drop aisle order for one store branch."""
    data = body(schemas.StoreOrder)
    with db().session() as s:
        st = s.get(Store, sid) or _raise(not_found("Store"))
        seen: set[str] = set()
        st.category_order = [c for c in data.category_order if not (c in seen or seen.add(c))]
        return jsonify(serialize.store(st))
