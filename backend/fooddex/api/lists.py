from flask import jsonify, request
from sqlalchemy import select

from fooddex import availability, history, schemas, serialize, services
from fooddex.api import api, body, db
from fooddex.api.inventory import _raise
from fooddex.errors import not_found
from fooddex.models import ListEntry, Product, ShoppingList, Store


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


@api.patch("/lists/<int:lid>")
def update_list(lid: int):
    data = body(schemas.ListPatch)
    with db().session() as s:
        sl = s.get(ShoppingList, lid) or _raise(not_found("List"))
        for k, v in data.model_dump(exclude_unset=True, exclude_none=True).items():
            setattr(sl, k, v)
        return jsonify(serialize.shopping_list(sl))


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
        if store_id and (not store or store.id != store_id):
            # A store not linked to this list can still be picked (shopping somewhere new).
            store = s.get(Store, store_id) or store
        groups = services.sorted_entries(s, list(sl.entries), store)
        return jsonify(
            serialize.shopping_list(sl)
            | {
                "store": serialize.store(store) if store else None,
                "stores": [serialize.store(st) for st in sl.stores],
                "groups": [
                    {
                        "title": g["title"],
                        "aisle_id": g["aisle_id"],
                        "only_at": g["only_at"],
                        "away": g["away"],
                        "where": g["where"],
                        "entries": [serialize.entry(e) for e in g["entries"]],
                    }
                    for g in groups
                ],
            }
        )


@api.post("/lists/<int:lid>/entries")
def add_entry(lid: int):
    data = body(schemas.EntryIn)
    with db().session() as s:
        s.get(ShoppingList, lid) or _raise(not_found("List"))
        fields = data.model_dump(exclude={"amount", "unit"})
        # A typed "Milch" is the Milk item: it takes the type's category, and its aisle placement.
        if data.product_id is not None:
            s.get(Product, data.product_id) or _raise(not_found("Product"))
        create = data.product_id is None  # an exact product is not a new item; it may have its own type
        if t := services.entry_type(s, data.name, data.type_id, data.category, create):
            fields["type_id"] = t.id
            if "category" not in data.model_fields_set or data.category == "Other":
                fields["category"] = t.category
            fields["form"] = data.form or t.form
            # "Mayo" typed or tapped is the household's usual mayo when the item has one ("Any brand" clears it).
            if data.product_id is None and t.preferred_product_id:
                fields["product_id"] = t.preferred_product_id
            services.listed(t)
        elif data.type_id is not None:
            raise not_found("Item type")
        e = ListEntry(list_id=lid, **fields)
        s.add(e)
        s.flush()
        if data.amount is not None or data.unit is not None:
            services.apply_amount(e, data.amount, data.unit)
        return jsonify(serialize.entry(e)), 201


@api.patch("/entries/<int:eid>")
def update_entry(eid: int):
    data = body(schemas.EntryPatch)
    with db().session() as s:
        e = s.get(ListEntry, eid) or _raise(not_found("Entry"))
        fields = data.model_dump(exclude_unset=True)
        if fields.get("labels", []) is None:
            fields.pop("labels")
        if fields.get("product_id") is not None:
            s.get(Product, fields["product_id"]) or _raise(not_found("Product"))
        if "amount" in fields or "unit" in fields:
            services.apply_amount(e, fields.pop("amount", e.amount), fields.pop("unit", None))
        store_id = fields.pop("store_id", None)
        ticked = bool(fields.get("done")) and not e.done
        if ticked and store_id is not None:
            availability.record_purchase(s, e, s.get(Store, store_id) or _raise(not_found("Store")))
        for k, v in fields.items():
            setattr(e, k, v)
        if ticked:
            history.bought(s, e)
        s.flush()
        s.refresh(e)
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


@api.put("/lists/<int:lid>/stores")
def set_list_stores(lid: int):
    """The stores this list is shopped at (Groceries: Migros and Coop branches; IKEA: IKEA)."""
    data = body(schemas.ListStoresIn)
    with db().session() as s:
        sl = s.get(ShoppingList, lid) or _raise(not_found("List"))
        stores = [s.get(Store, i) or _raise(not_found("Store")) for i in dict.fromkeys(data.store_ids)]
        sl.stores = stores
        s.flush()
        return jsonify([serialize.store(st) for st in sl.stores])
