from datetime import date

from fooddex import off, opened
from fooddex.models import (
    Aisle,
    Brand,
    Category,
    ItemPlacement,
    ItemType,
    ListEntry,
    Place,
    Product,
    ShoppingList,
    StockItem,
    Store,
    StoreChain,
    StoreRule,
)


def place(p: Place, counts: dict[int, tuple[int, int]] | None = None) -> dict:
    items, soon = (counts or {}).get(p.id, (0, 0))
    return {
        "id": p.id,
        "name": p.name,
        "kind": p.kind,
        "parent_id": p.parent_id,
        "icon": p.icon,
        "colour": p.colour,
        "label_code": p.label_code,
        "check_every_days": p.check_every_days,
        "last_checked_at": p.last_checked_at.isoformat() if p.last_checked_at else None,
        "position": p.position,
        "item_count": items,
        "use_soon_count": soon,
    }


def product(p: Product) -> dict:
    return {
        "id": p.id,
        "name": p.name,
        "barcode": p.barcode,
        "brand": p.brand,
        "category": p.category,
        "icon": p.icon,
        "colour": p.colour,
        "image_url": p.image_url,
        "min_stock": p.min_stock,
        "min_fill": p.min_fill,
        "list_id": p.list_id,
        "auto_list": p.auto_list,
        "source": p.source,
        "in_stock": sum(s.quantity for s in p.stock),
        "type_id": p.type_id,
        "type_name_de": p.type.name_de if p.type else None,
        "type_name_en": p.type.name_en if p.type else None,
        "package_amount": p.package_amount,
        "package_unit": p.package_unit,
        "pack_count": p.pack_count,
        "off_categories": list(p.off_categories or []),
        "labels": list(p.labels or []),
        "allergens": list(p.allergens or []),
        "traces": list(p.traces or []),
        "nutrition": dict(p.nutrition or {}),
        "nutriscore": p.nutriscore,
        "nova": p.nova,
        "storage": p.storage,
        "opened_days": p.opened_days,
        # What the storage text says an opened package keeps, shown as a hint when there is no own rule.
        "opened_days_suggested": opened.days_from_text(p.storage),
        "form": p.form,
        "brand_id": p.brand_id,
        "sold_anywhere": p.sold_anywhere,
        "favourite": p.favourite,
        # Read-only Open Food Facts details from off_data: ingredients, all brands, photos, Eco-Score, ...
        "details": off.details(p.off_data),
    }


def item_type(t: ItemType, in_stock: float | None = None, products: bool = False) -> dict:
    out = {
        "id": t.id,
        "key": t.key,
        "name_de": t.name_de,
        "name_en": t.name_en,
        "category": t.category,
        "subcategory": t.subcategory,
        "icon": t.icon,
        "colour": t.colour,
        "off_tags": list(t.off_tags or []),
        "tags": list(t.tags or []),
        "catalog_tags": list(t.catalog_tags or []),
        "aliases": list(t.aliases or []),
        "own_aliases": list(t.own_aliases or []),
        "form": t.form,
        "min_stock": t.min_stock,
        "min_fill": t.min_fill,
        "repeat_every": t.repeat_every,
        "repeat_unit": t.repeat_unit,
        "repeat_next": t.repeat_next.isoformat() if t.repeat_next else None,
        "auto_list": t.auto_list,
        "list_id": t.list_id,
        "preferred_product_id": t.preferred_product_id,
        "hidden": t.hidden,
        "favourite": t.favourite,
        "unit": t.unit,
        "opened_days": t.opened_days,
        "product_count": len(t.products),
        "in_stock": in_stock if in_stock is not None else sum(st.quantity for p in t.products for st in p.stock),
    }
    if products:
        out["products"] = [product(p) for p in t.products]
    return out


def stock(s: StockItem, today: date | None = None) -> dict:
    # Days left count from the earlier of best-before and the opened countdown (fooddex.opened).
    until = opened.use_by(s)
    days = (until - (today or date.today())).days if until else None
    open_by = opened.opened_use_by(s)
    return {
        "id": s.id,
        "product_id": s.product_id,
        "product_name": s.product.name,
        # Without its own look, a product shows its item's (Milk), so the inventory isn't all baskets.
        "icon": s.product.icon or (s.product.type.icon if s.product.type else None),
        "category": s.product.category,
        "place_id": s.place_id,
        "place_name": s.place.name,
        "quantity": s.quantity,
        "unit": s.unit,
        "expires_on": s.expires_on.isoformat() if s.expires_on else None,
        "days_left": days,
        "opened_on": s.opened_on.isoformat() if s.opened_on else None,
        "opened_use_by": open_by.isoformat() if open_by else None,
        "colour": s.product.colour or (s.product.type.colour if s.product.type else None),
        "package_amount": s.package_amount,
        "package_unit": s.package_unit,
        "fill_percent": s.fill_percent,
    }


def store(s: Store) -> dict:
    return {
        "id": s.id,
        "chain_id": s.chain_id,
        "chain_name": s.chain.name if s.chain else None,
        "name": s.name,
        "own_aisles": s.own_aisles,
        "latitude": s.latitude,
        "longitude": s.longitude,
        "label": f"{s.chain.name} {s.name}" if s.chain else s.name,
        "address": s.address,
    }


def aisle(a: Aisle) -> dict:
    return {
        "id": a.id,
        "chain_id": a.chain_id,
        "store_id": a.store_id,
        "name": a.name,
        "position": a.position,
        "categories": list(a.categories or []),
        "tags": list(a.tags or []),
        "item_order": list(a.item_order or []),
    }


def placement(p: ItemPlacement) -> dict:
    return {"id": p.id, "chain_id": p.chain_id, "store_id": p.store_id, "item": p.item, "aisle_name": p.aisle_name}


def chain(c: StoreChain) -> dict:
    return {
        "id": c.id,
        "name": c.name,
        "colour": c.colour,
        "stores": [store(s) for s in c.stores],
        "builtin_key": c.builtin_key,
        "kind": c.kind,
        "website": c.website,
        "new_layout": c.new_layout,
    }


def entry(e: ListEntry) -> dict:
    return {
        "id": e.id,
        "list_id": e.list_id,
        "product_id": e.product_id,
        "product_name": e.product.name if e.product else None,
        "type_id": e.type_id,
        "name": e.name,
        "form": e.form,
        "labels": list(e.labels or []),
        "note": e.note,
        "category": e.category,
        "done": e.done,
        "reason": e.reason,
        "chain_id": e.chain_id,
        "chain_name": e.chain.name if e.chain else None,
        "amount": e.amount,
        "unit": e.unit,
        # The linked product's size ("500 g"), so the list says which pack to get.
        "package_amount": e.product.package_amount if e.product else None,
        "package_unit": e.product.package_unit if e.product else None,
    }


def shopping_list(sl: ShoppingList) -> dict:
    return {
        "id": sl.id,
        "name": sl.name,
        "position": sl.position,
        "auto_store": sl.auto_store,
        "open_count": sum(1 for e in sl.entries if not e.done),
    }


def category(c: Category, items: int = 0, products: int = 0, subs: list[dict] | None = None) -> dict:
    return {
        "id": c.id,
        "uid": c.uid,
        "key": c.key,
        "parent": c.parent,
        "name_de": c.name_de,
        "name_en": c.name_en,
        "icon": c.icon,
        "colour": c.colour,
        "position": c.position,
        "starter": c.starter,
        "hidden": c.hidden,
        "item_count": items,
        "product_count": products,
        "subs": subs or [],
    }


def brand(b: Brand, chain_ids: list[int]) -> dict:
    return {"id": b.id, "name": b.name, "off_tag": b.off_tag, "builtin_key": b.builtin_key, "chain_ids": chain_ids}


def rule(r: StoreRule) -> dict:
    return {
        "id": r.id,
        "chain_id": r.chain_id,
        "store_id": r.store_id,
        "kind": r.kind,
        "brand_id": r.brand_id,
        "product_id": r.product_id,
        "type_id": r.type_id,
        "item": r.item,
        "off_tag": r.off_tag,
        "created_at": r.created_at.isoformat(),
    }
