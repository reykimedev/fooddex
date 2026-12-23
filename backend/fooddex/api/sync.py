"""Sync endpoints for the offline apps. The rules live next to each action below; see fooddex.sync for the counter.

Each action ends as one of:
- applied: done as asked (also when it was already done, such as deleting a deleted entry). An update leaves
  a field alone that was changed after the action was made (see fooddex.sync); `kept` names those fields.
- merged: folded into an existing row (`into` names that row): two people added "Milk", or a batch was topped up
- skipped: the row it changes was deleted on the server; the delete wins
- rejected: not possible (`code` says why): invalid data, or the list it adds to is gone
"""

from collections.abc import Callable
from datetime import UTC, datetime

from flask import g, jsonify, request
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from fooddex import availability, categories, history, live, reminders, services, similar_item, stores, sync
from fooddex import schemas as sc
from fooddex.api import api, body, db
from fooddex.api.cards import check_number
from fooddex.api.prices import new_price
from fooddex.errors import ApiError
from fooddex.models import (
    Aisle,
    Brand,
    Category,
    ItemPlacement,
    ItemType,
    ListEntry,
    LoyaltyCard,
    Place,
    Price,
    Product,
    ShoppingList,
    StockItem,
    Store,
    StoreChain,
    StoreRule,
    SyncAction,
    Synced,
)

MAX_PUSH_BYTES = 256 * 1024

Result = dict


@api.get("/sync/pull")
def sync_pull():
    since = request.args.get("since", default=0, type=int)
    with db().session() as s:
        return jsonify(sync.pull(s, since, g.user["id"]))


@api.get("/sync/wait")
def sync_wait():
    """Answers once the household's counter is past `since`, or after `wait` seconds (at most 25)."""
    since = request.args.get("since", default=0, type=int)
    seconds = min(max(request.args.get("wait", default=live.MAX_WAIT_SECONDS, type=float), 0), live.MAX_WAIT_SECONDS)

    def read() -> int:
        with db().session() as s:
            return sync.cursor(s)[0]

    try:
        rev = live.changes.wait(since, seconds, read)
    except live.Full:
        raise ApiError(503, "busy", "Too many apps are waiting for changes; try again later") from None
    return jsonify({"cursor": rev, "changed": rev > since})


@api.post("/sync/push")
def sync_push():
    if (request.content_length or 0) > MAX_PUSH_BYTES:
        raise ApiError(413, "too_large", "Send at most 256 KB of changes at once")
    data = body(sc.SyncPush)
    results = [_apply(a) for a in data.actions]
    with db().session() as s:
        sync.purge(s)
        rev, _ = sync.cursor(s)
    return jsonify({"results": results, "cursor": rev, "clock": sync.clock()})


# Buy history, ratings and never-buy (#256). The action's uid is the product's: each product has one history row.


def history_add(s: Session, uid: str, data: dict) -> Result:
    history.entry(s, _need(s, Product, uid))
    return APPLIED


def history_rate(s: Session, uid: str, data: dict) -> Result:
    """Only the sender's own rating: each member has one per product, so two phones never clash over it."""
    d = sc.SyncHistoryRate.model_validate(data)
    history.rate(s, _need(s, Product, uid), g.user["id"], d.stars, d.note)
    return APPLIED


def history_never_buy(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncNeverBuy.model_validate(data)
    p = _need(s, Product, uid)
    fields, result = _fresh(s, history.entry(s, p), {"never_buy": d.never_buy})
    history.never_buy(s, p, g.user["id"], d.never_buy, set(fields))
    return result


# Reminders (#260): the phones work them out themselves; the member's dismissals and switches come here.


def reminder_dismiss(s: Session, uid: str, data: dict) -> Result:
    """Only the sender's own. Two phones putting the same one away end up with one row."""
    d = sc.SyncReminderDismiss.model_validate(data)
    reason = reminders.Reason(d.key, d.kind, d.title, d.detail)
    row = reminders.dismiss(s, g.user["id"], reason, datetime.now(UTC), uid)
    if row.uid != uid:
        sync.merged(s, uid, row)
        return {"status": "merged", "into": row.uid}
    return APPLIED


def reminder_settings(s: Session, uid: str, data: dict) -> Result:
    """The sender's own switches. Each member has one row: a phone that made its own is folded into it."""
    d = sc.SyncReminderSettings.model_validate(data)
    cfg = reminders.settings_of(s, g.user["id"])
    fields, result = _fresh(s, cfg, d.model_dump(include=d.model_fields_set - {"user_id"}))
    reminders.change_settings(cfg, fields, datetime.now(UTC))
    if cfg.uid != uid:
        sync.merged(s, uid, cfg)
        return {"status": "merged", "into": cfg.uid} | ({"kept": result["kept"]} if "kept" in result else {})
    return result


# Store cards (#261): only who added a card changes or removes it, shared or not.


def _own_card(s: Session, c: LoyaltyCard) -> LoyaltyCard:
    if c.user_id != g.user["id"]:
        raise ApiError(403, "forbidden", "Only who added a card can change it")
    return c


def card_create(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncCardCreate.model_validate(data)
    if _exists(s, LoyaltyCard, uid):
        return APPLIED
    check_number(d.format, d.number)
    chain_id = _opt_id(s, StoreChain, d.chain_uid)
    fields = d.model_dump(exclude={"chain_uid"})
    s.add(LoyaltyCard(uid=uid, user_id=g.user["id"], chain_id=chain_id, **fields))
    return APPLIED


def card_update(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncCardUpdate.model_validate(data)
    c = _own_card(s, _need(s, LoyaltyCard, uid))
    asked = d.model_dump(exclude_unset=True)
    if "chain_uid" in asked:
        asked["chain_id"] = _opt_id(s, StoreChain, asked.pop("chain_uid"))
    fields, result = _fresh(s, c, {k: v for k, v in asked.items() if v is not None or k == "chain_id"})
    for k, v in fields.items():
        setattr(c, k, v)
    check_number(c.format, c.number)
    return result


def card_delete(s: Session, uid: str, data: dict) -> Result:
    if c := _gone_ok(s, LoyaltyCard, uid):
        s.delete(_own_card(s, c))
    return APPLIED


# Stores, chains, aisles, placements and brands, edited offline (#258)


def _gone_ok[T: Synced](s: Session, model: type[T], uid: str) -> T | None:
    """For a delete: a row already deleted is fine."""
    try:
        return sync.find(s, model, uid)
    except sync.Gone:
        return None


def _delete(model: type[Synced]) -> Callable[[Session, str, dict], Result]:
    def handler(s: Session, uid: str, data: dict) -> Result:
        if obj := _gone_ok(s, model, uid):
            s.delete(obj)
        return APPLIED

    return handler


def _update(model: type[Synced], schema: type[sc.In]) -> Callable[[Session, str, dict], Result]:
    def handler(s: Session, uid: str, data: dict) -> Result:
        obj = _need(s, model, uid)
        fields, result = _fresh(s, obj, schema.model_validate(data).model_dump(exclude_unset=True))
        for k, v in fields.items():
            setattr(obj, k, v)
        return result

    return handler


def chain_create(s: Session, uid: str, data: dict) -> Result:
    """Two phones adding "Volg" offline end up with one chain."""
    d = sc.SyncChainCreate.model_validate(data)
    if _exists(s, StoreChain, uid):
        return APPLIED
    if known := s.scalar(select(StoreChain).where(func.lower(StoreChain.name) == d.name.lower())):
        sync.merged(s, uid, known)
        return {"status": "merged", "into": known.uid}
    s.add(StoreChain(uid=uid, **d.model_dump()))
    return APPLIED


def store_create(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncStoreCreate.model_validate(data)
    if _exists(s, Store, uid):
        return APPLIED
    s.add(
        Store(
            uid=uid,
            name=d.name,
            chain_id=_opt_id(s, StoreChain, d.chain_uid),
            latitude=d.latitude,
            longitude=d.longitude,
        )
    )
    return APPLIED


def store_customise(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncStoreCustomise.model_validate(data)
    stores.customise(s, _need(s, Store, uid), d.aisle_uids)
    return APPLIED


def store_inherit(s: Session, uid: str, data: dict) -> Result:
    stores.inherit(s, _need(s, Store, uid))
    return APPLIED


def aisle_create(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncAisleCreate.model_validate(data)
    if _exists(s, Aisle, uid):
        return APPLIED
    chain = _need(s, StoreChain, d.chain_uid) if d.chain_uid else None
    store = _need(s, Store, d.store_uid) if d.store_uid else None
    stores.check_owner(chain, store)
    stores.add_aisle(s, chain.id if chain else None, store.id if store else None, d.name, d.categories, uid, d.tags)
    return APPLIED


def aisle_update(s: Session, uid: str, data: dict) -> Result:
    d = sc.AislePatch.model_validate(data)
    a = _need(s, Aisle, uid)
    fields, result = _fresh(s, a, d.model_dump(exclude_unset=True, exclude_none=True))
    if "name" in fields:
        a.name = fields["name"]
    if "categories" in fields:
        stores.take_categories(s, a, fields["categories"])
    if "tags" in fields:
        stores.take_tags(s, a, fields["tags"])
    if "item_order" in fields:
        stores.order_items(a, fields["item_order"])
    return result


def aisle_order(s: Session, uid: str, data: dict) -> Result:
    """The walking order of one chain or branch. Aisles deleted meanwhile are left out."""
    d = sc.SyncAisleOrder.model_validate(data)
    aisles = [a for u in d.aisle_uids if (a := _gone_ok(s, Aisle, u)) is not None]
    if aisles:
        stores.order_aisles(aisles)
    return APPLIED


def placement_set(s: Session, uid: str, data: dict) -> Result:
    """One item per chain or branch: a second phone placing the same item moves the one that is there."""
    d = sc.SyncPlacementSet.model_validate(data)
    if p := _exists(s, ItemPlacement, uid):
        p.aisle_name = d.aisle_name  # type: ignore[attr-defined]
        return APPLIED
    p, existed = stores.place(
        s, _opt_id(s, StoreChain, d.chain_uid), _opt_id(s, Store, d.store_uid), d.item, d.aisle_name, uid
    )
    if existed:
        sync.merged(s, uid, p)
        return {"status": "merged", "into": p.uid}
    return APPLIED


def brand_create(s: Session, uid: str, data: dict) -> Result:
    d = sc.BrandIn.model_validate(data)
    if _exists(s, Brand, uid):
        return APPLIED
    if known := s.scalar(select(Brand).where(func.lower(Brand.name) == d.name.lower())):
        sync.merged(s, uid, known)
        return {"status": "merged", "into": known.uid}
    s.add(Brand(uid=uid, name=d.name, off_tag=d.off_tag))
    return APPLIED


def brand_update(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncBrandUpdate.model_validate(data)
    b = _need(s, Brand, uid)
    fields, result = _fresh(s, b, d.model_dump(exclude_unset=True, exclude_none=True, exclude={"chain_uids"}))
    if "name" in fields:
        b.name = fields["name"]
    if d.chain_uids is not None:
        s.flush()
        stores.set_brand_chains(s, b, {_need(s, StoreChain, c).id for c in d.chain_uids})
    return result


def list_stores(s: Session, uid: str, data: dict) -> Result:
    """The stores a list is shopped at, as the phone last set them; stores deleted meanwhile are left out."""
    d = sc.SyncListStores.model_validate(data)
    sl = _need(s, ShoppingList, uid)
    sl.stores = [st for u in dict.fromkeys(d.store_uids) if (st := _gone_ok(s, Store, u)) is not None]
    return APPLIED


# Prices seen in a store, added offline (#259)


def price_add(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncPriceAdd.model_validate(data)
    if _exists(s, Price, uid):
        return APPLIED
    product = _need(s, Product, d.product_uid)
    store = _need(s, Store, d.store_uid) if d.store_uid else None
    chain = _need(s, StoreChain, d.chain_uid) if d.chain_uid else None
    s.add(new_price(product.id, store, chain, d.amount_cents, d.seen_on, d.discounted, d.source, uid))
    return APPLIED


# Store rules ("not here", taken on the phone in the shop)


def rule_create(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncRuleCreate.model_validate(data)
    if _exists(s, StoreRule, uid):
        return APPLIED
    r = StoreRule(
        uid=uid,
        chain_id=_opt_id(s, StoreChain, d.chain_uid),
        store_id=_opt_id(s, Store, d.store_uid),
        kind=d.kind,
        brand_id=_opt_id(s, Brand, d.brand_uid),
        product_id=_opt_id(s, Product, d.product_uid),
        type_id=_opt_id(s, ItemType, d.type_uid),
        item=availability.item_key(d.item) if d.item else None,
        off_tag=d.off_tag,
    )
    availability.check_rule(r)
    s.add(r)
    return APPLIED


def rule_delete(s: Session, uid: str, data: dict) -> Result:
    try:
        r = sync.find(s, StoreRule, uid)
    except sync.Gone:
        return APPLIED
    if r:
        s.delete(r)
    return APPLIED


def _apply(a: sc.SyncActionIn) -> Result:
    """One action in its own transaction, recorded with its result so a resend gets the same answer."""
    with db().session() as s:
        if (before := sync.done_before(s, a.id)) is not None:
            return before
    at = sync.stamp_ms(a.at) if a.at else None
    try:
        with db().session() as s:
            sync.acting_at(s, at)
            result = {"id": a.id, "uid": a.uid} | HANDLERS[a.type](s, a.uid, a.data)
            s.add(SyncAction(id=a.id, user_id=g.user["id"], type=a.type, result=result))
            return result
    except sync.Gone as e:
        status = "rejected" if a.type.endswith((".create", ".add")) else "skipped"
        result = {"id": a.id, "uid": a.uid, "status": status, "code": "deleted", "message": str(e)}
    except ValidationError as e:
        msg = "; ".join(f"{'.'.join(str(p) for p in err['loc'])}: {err['msg']}" for err in e.errors())
        result = {"id": a.id, "uid": a.uid, "status": "rejected", "code": "invalid", "message": msg}
    except ApiError as e:
        result = {"id": a.id, "uid": a.uid, "status": "rejected", "code": e.code, "message": e.message}
    with db().session() as s:
        s.add(SyncAction(id=a.id, user_id=g.user["id"], type=a.type, result=result))
    return result


def _need[T: Synced](s: Session, model: type[T], uid: str) -> T:
    obj = sync.find(s, model, uid)
    if obj is None:
        raise ApiError(404, "not_found", f"{sync.NAMES[model]} {uid} not found")
    return obj


def _opt_id(s: Session, model: type[Synced], uid: str | None) -> int | None:
    return _need(s, model, uid).id if uid else None  # type: ignore[attr-defined]


def _exists(s: Session, model: type[Synced], uid: str) -> Synced | None:
    """A create sent again (or its uid already used) is a no-op."""
    return sync.find(s, model, uid)


APPLIED = {"status": "applied"}


def _fresh(s: Session, obj: Synced, fields: dict) -> tuple[dict, Result]:
    """The fields the action may still write, and its result naming the ones a newer change keeps."""
    keep = sync.fresh(s, obj, fields)
    kept = sorted(set(fields) - set(keep))
    return keep, APPLIED | {"kept": kept} if kept else APPLIED


# Lists


def list_create(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncListCreate.model_validate(data)
    if _exists(s, ShoppingList, uid):
        return APPLIED
    n = s.scalar(select(func.count(ShoppingList.id))) or 0
    s.add(ShoppingList(uid=uid, name=d.name, position=n))
    return APPLIED


def list_update(s: Session, uid: str, data: dict) -> Result:
    d = sc.ListPatch.model_validate(data)
    sl = _need(s, ShoppingList, uid)
    fields, result = _fresh(s, sl, d.model_dump(exclude_unset=True, exclude_none=True))
    for k, v in fields.items():
        setattr(sl, k, v)
    return result


def list_delete(s: Session, uid: str, data: dict) -> Result:
    try:
        sl = sync.find(s, ShoppingList, uid)
    except sync.Gone:
        return APPLIED
    if sl:
        s.delete(sl)
    return APPLIED


def list_clear_done(s: Session, uid: str, data: dict) -> Result:
    """Removes only the entries the phone saw ticked and that are still ticked here (someone may have unticked)."""
    d = sc.SyncClearDone.model_validate(data)
    sl = _need(s, ShoppingList, uid)
    for euid in d.entry_uids:
        try:
            e = sync.find(s, ListEntry, euid)
        except sync.Gone:
            continue
        if e and e.list_id == sl.id and e.done:
            s.delete(e)
    return APPLIED


# Entries


def entry_create(s: Session, uid: str, data: dict) -> Result:
    """Adding what is already open on the list merges into it; notes are joined.

    Already open means: the same item type ("Milch" and "Milk" are one), else the same product, else the same name.
    """
    d = sc.SyncEntryCreate.model_validate(data)
    if _exists(s, ListEntry, uid):
        return APPLIED
    sl = _need(s, ShoppingList, d.list_uid)
    product_id = _opt_id(s, Product, d.product_uid)
    chain_id = _opt_id(s, StoreChain, d.chain_uid)
    t = services.entry_type(s, d.name, _opt_id(s, ItemType, d.type_uid), d.category, create=product_id is None)
    # The item's usual product, as when added online.
    product_id = product_id or (t.preferred_product_id if t else None)
    if t:
        same = ListEntry.type_id == t.id
    elif product_id:
        same = ListEntry.product_id == product_id
    else:
        same = func.lower(ListEntry.name) == d.name.lower()
    dup = s.scalar(select(ListEntry).where(ListEntry.list_id == sl.id, ListEntry.done.is_(False), same))
    if dup:
        if d.note and d.note not in dup.note:
            dup.note = f"{dup.note}; {d.note}" if dup.note else d.note
        if product_id and dup.product_id is None:
            dup.product_id = product_id
        if d.amount is not None and dup.amount is None:
            services.apply_amount(dup, d.amount, d.unit)
        sync.merged(s, uid, dup)
        return {"status": "merged", "into": dup.uid}
    e = ListEntry(
        uid=uid,
        list_id=sl.id,
        name=d.name,
        note=d.note,
        category=t.category if t and ("category" not in d.model_fields_set or d.category == "Other") else d.category,
        product_id=product_id,
        type_id=t.id if t else None,
        chain_id=chain_id,
        form=d.form or (t.form if t else None),
        labels=d.labels,
    )
    s.add(e)
    services.listed(t)
    if d.amount is not None or d.unit is not None:
        s.flush()
        services.apply_amount(e, d.amount, d.unit)
    return APPLIED


def entry_update(s: Session, uid: str, data: dict) -> Result:
    """Only the fields sent are written, so one person's tick and another's note both stay."""
    d = sc.SyncEntryUpdate.model_validate(data)
    e = _need(s, ListEntry, uid)
    fields, result = _fresh(s, e, d.model_dump(exclude_unset=True))
    if "chain_uid" in fields:
        e.chain_id = _opt_id(s, StoreChain, fields.pop("chain_uid"))
    if "product_uid" in fields:
        e.product_id = _opt_id(s, Product, fields.pop("product_uid"))
    store_id = _opt_id(s, Store, fields.pop("store_uid", None))
    ticked = bool(fields.get("done")) and not e.done
    if ticked and store_id:
        availability.record_purchase(s, e, s.get(Store, store_id))  # type: ignore[arg-type]
    if "amount" in fields or "unit" in fields:
        # Sent as null, the amount is cleared ("some").
        services.apply_amount(e, fields.pop("amount", e.amount), fields.pop("unit", None))
    for k, v in fields.items():
        if v is not None:
            setattr(e, k, v)
    if ticked:
        history.bought(s, e)
    return result


def entry_delete(s: Session, uid: str, data: dict) -> Result:
    try:
        e = sync.find(s, ListEntry, uid)
    except sync.Gone:
        return APPLIED
    if e:
        s.delete(e)
    return APPLIED


# Products and places


def product_create(s: Session, uid: str, data: dict) -> Result:
    """A barcode the server already knows merges into that product."""
    d = sc.SyncProductCreate.model_validate(data)
    if _exists(s, Product, uid):
        return APPLIED
    if d.barcode and (known := s.scalar(select(Product).where(Product.barcode == d.barcode))):
        sync.merged(s, uid, known)
        return {"status": "merged", "into": known.uid}
    fields = sc.without_unset_details(d.model_dump(exclude={"list_uid", "type_uid"}))
    p = Product(uid=uid, list_id=_opt_id(s, ShoppingList, d.list_uid), **fields)
    s.add(p)
    services.set_type(p, _opt_id(s, ItemType, d.type_uid), d.model_fields_set)
    services.follow_type_category(s, p, "category" in d.model_fields_set)
    return APPLIED


def product_update(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncProductUpdate.model_validate(data)
    p = _need(s, Product, uid)
    fields, result = _fresh(s, p, sc.without_unset_details(d.model_dump(exclude_unset=True)))
    if "list_uid" in fields:
        p.list_id = _opt_id(s, ShoppingList, fields.pop("list_uid"))
    if "type_uid" in fields:
        services.set_type(p, _opt_id(s, ItemType, fields.pop("type_uid")), set(fields))
    for k, v in fields.items():
        if v is not None:
            setattr(p, k, v)
    services.follow_type_category(s, p, fields.get("category") is not None)
    return result


# Item types


def type_create(s: Session, uid: str, data: dict) -> Result:
    """Two phones adding "Senf" offline end up with one type."""
    d = sc.SyncTypeCreate.model_validate(data)
    if _exists(s, ItemType, uid):
        return APPLIED
    name_en = d.name_en or d.name_de
    if known := services.type_by_name(s, d.name_de) or services.type_by_name(s, name_en):
        sync.merged(s, uid, known)
        return {"status": "merged", "into": known.uid}
    fields = d.model_dump(exclude={"list_uid"}) | {"name_en": name_en}
    t = ItemType(uid=uid, list_id=_opt_id(s, ShoppingList, d.list_uid), **fields)
    s.add(t)
    if "category" not in d.model_fields_set:
        s.flush()
        similar_item.place(s, t)
    return APPLIED


def type_update(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncTypeUpdate.model_validate(data)
    t = _need(s, ItemType, uid)
    fields, result = _fresh(s, t, d.model_dump(exclude_unset=True))
    if "list_uid" in fields:
        t.list_id = _opt_id(s, ShoppingList, fields.pop("list_uid"))
    if "preferred_product_uid" in fields:
        pid = _opt_id(s, Product, fields.pop("preferred_product_uid"))
        if pid is not None and s.get(Product, pid).type_id != t.id:  # type: ignore[union-attr]
            raise ApiError(422, "invalid", "The usual product must belong to this item")
        t.preferred_product_id = pid
    services.edit_type(t, fields)
    return result


def type_delete(s: Session, uid: str, data: dict) -> Result:
    """As on the normal endpoint: a starter type is hidden, the household's own is deleted."""
    try:
        t = sync.find(s, ItemType, uid)
    except sync.Gone:
        return APPLIED
    if t and t.key:
        t.hidden = True
        for p in t.products:
            p.type_id = None
    elif t:
        s.delete(t)
    return APPLIED


def _label_free(s: Session, code: str | None, uid: str) -> None:
    if code and s.scalar(select(Place).where(Place.label_code == code, Place.uid != uid)):
        raise ApiError(409, "exists", "Another box already has this label")


def place_create(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncPlaceCreate.model_validate(data)
    if _exists(s, Place, uid):
        return APPLIED
    _label_free(s, d.label_code, uid)
    fields = d.model_dump(exclude={"parent_uid"})
    s.add(Place(uid=uid, parent_id=_opt_id(s, Place, d.parent_uid), **fields))
    return APPLIED


def place_update(s: Session, uid: str, data: dict) -> Result:
    d = sc.PlacePatch.model_validate(data)
    p = _need(s, Place, uid)
    fields, result = _fresh(s, p, d.model_dump(exclude_unset=True))
    if "label_code" in fields:
        _label_free(s, fields["label_code"], uid)
    for k, v in fields.items():
        setattr(p, k, v)
    return result


def place_checked(s: Session, uid: str, data: dict) -> Result:
    _need(s, Place, uid).last_checked_at = datetime.now(UTC)
    return APPLIED


def place_delete(s: Session, uid: str, data: dict) -> Result:
    """A place goes with its boxes and what is in them, as on the normal endpoint."""
    try:
        p = sync.find(s, Place, uid)
    except sync.Gone:
        return APPLIED
    if p:
        s.delete(p)
    return APPLIED


# Stock: amounts are added and taken away, never overwritten, so two people's changes add up.


def stock_add(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncStockAdd.model_validate(data)
    if _exists(s, StockItem, uid):
        return APPLIED
    product = _need(s, Product, d.product_uid)
    place = _need(s, Place, d.place_uid)
    item, topped_up = services.add_stock(
        s,
        product.id,
        place.id,
        d.quantity,
        d.unit,
        d.expires_on,
        uid=uid,
        package_amount=d.package_amount,
        package_unit=d.package_unit,
        fill_percent=d.fill_percent,
    )
    if topped_up:
        sync.merged(s, uid, item)
        return {"status": "merged", "into": item.uid}
    return APPLIED


def stock_use(s: Session, uid: str, data: dict) -> Result:
    """Takes the amount away (at most what is left). Running out puts the product on its list, once."""
    d = sc.SyncStockUse.model_validate(data)
    item = _need(s, StockItem, uid)
    left, added = services.use(s, item, min(d.amount, item.quantity), d.entry_uid)
    return APPLIED | {"left": left, "entry_uid": added.uid if added else None}


def stock_move(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncStockMove.model_validate(data)
    item = _need(s, StockItem, uid)
    place = _need(s, Place, d.place_uid)
    fields, result = _fresh(s, item, {"place_uid": place.id})
    if fields:
        item.place_id = place.id
    return result


def stock_delete(s: Session, uid: str, data: dict) -> Result:
    """Removed from its place; a batch another phone already removed is fine."""
    try:
        item = sync.find(s, StockItem, uid)
    except sync.Gone:
        return APPLIED
    if item is not None:
        s.delete(item)
    return APPLIED


# Categories


def category_create(s: Session, uid: str, data: dict) -> Result:
    """Two phones adding "Party" offline end up with one category."""
    d = sc.SyncCategoryCreate.model_validate(data)
    if _exists(s, Category, uid):
        return APPLIED
    categories.check_parent(s, d.parent)
    if known := categories.find(s, d.name_de, parent=d.parent) or categories.find(
        s, d.name_en or d.name_de, parent=d.parent
    ):
        sync.merged(s, uid, known)
        return {"status": "merged", "into": known.uid}
    categories.create(s, uid=uid, **d.model_dump())
    return APPLIED


def category_update(s: Session, uid: str, data: dict) -> Result:
    d = sc.SyncCategoryUpdate.model_validate(data)
    c = _need(s, Category, uid)
    fields, result = _fresh(s, c, d.model_dump(exclude_unset=True))
    for n in (fields.get("name_de"), fields.get("name_en")):
        if n and categories.find(s, n, exclude=c.id, parent=c.parent) is not None:
            raise ApiError(409, "exists", "A category with this name already exists")
    categories.edit(c, fields)
    return result


def category_delete(s: Session, uid: str, data: dict) -> Result:
    """As on the normal endpoint: a starter category is hidden, the household's own is deleted."""
    d = sc.SyncCategoryDelete.model_validate(data)
    try:
        c = sync.find(s, Category, uid)
    except sync.Gone:
        return APPLIED
    if c is not None:
        categories.remove(s, c, _need(s, Category, d.into_uid) if d.into_uid else None)
    return APPLIED


def stock_update(s: Session, uid: str, data: dict) -> Result:
    """Package size and fill level: the newest change wins, like the other updates."""
    d = sc.StockPatch.model_validate(data)
    item = _need(s, StockItem, uid)
    fields, result = _fresh(s, item, d.model_dump(exclude_unset=True))
    services.update_stock(item, fields)
    if "fill_percent" in fields:
        s.flush()
        services.restock(s, item.product)  # "below 20 %" puts it on the list (#92)
    return result


def stock_merge(s: Session, uid: str, data: dict) -> Result:
    """Pour the source's open package into this one; an emptied package is used up as with stock.use."""
    d = sc.SyncStockMerge.model_validate(data)
    into = _need(s, StockItem, uid)
    source = _need(s, StockItem, d.from_uid)
    services.check_merge(into, source)
    added = services.merge_open(s, into, source, d.entry_uid)
    return APPLIED | {"entry_uid": added.uid if added else None}


HANDLERS: dict[str, Callable[[Session, str, dict], Result]] = {
    "list.create": list_create,
    "list.update": list_update,
    "list.delete": list_delete,
    "list.clear_done": list_clear_done,
    "entry.create": entry_create,
    "entry.update": entry_update,
    "entry.delete": entry_delete,
    "product.create": product_create,
    "product.update": product_update,
    "history.add": history_add,
    "history.rate": history_rate,
    "history.never_buy": history_never_buy,
    "type.create": type_create,
    "type.update": type_update,
    "type.delete": type_delete,
    "place.create": place_create,
    "place.update": place_update,
    "place.checked": place_checked,
    "place.delete": place_delete,
    "stock.add": stock_add,
    "stock.use": stock_use,
    "stock.move": stock_move,
    "category.create": category_create,
    "category.update": category_update,
    "category.delete": category_delete,
    "chain.create": chain_create,
    "chain.update": _update(StoreChain, sc.ChainPatch),
    "chain.delete": _delete(StoreChain),
    "store.create": store_create,
    "store.update": _update(Store, sc.StorePatch),
    "store.delete": _delete(Store),
    "store.customise": store_customise,
    "store.inherit": store_inherit,
    "aisle.create": aisle_create,
    "aisle.update": aisle_update,
    "aisle.delete": _delete(Aisle),
    "aisle.order": aisle_order,
    "placement.set": placement_set,
    "placement.delete": _delete(ItemPlacement),
    "brand.create": brand_create,
    "brand.update": brand_update,
    "brand.delete": _delete(Brand),
    "list.stores": list_stores,
    "price.add": price_add,
    "price.delete": _delete(Price),
    "reminder.dismiss": reminder_dismiss,
    "reminder.settings": reminder_settings,
    "card.create": card_create,
    "card.update": card_update,
    "card.delete": card_delete,
    "rule.create": rule_create,
    "rule.delete": rule_delete,
    "stock.update": stock_update,
    "stock.merge": stock_merge,
    "stock.delete": stock_delete,
}
assert set(HANDLERS) == set(sc.ACTION_TYPES)
