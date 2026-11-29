from datetime import date

from fooddex.models import Aisle, ItemPlacement, ListEntry, Place, Product, ShoppingList, StockItem, Store, StoreChain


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
        "list_id": p.list_id,
        "auto_list": p.auto_list,
        "source": p.source,
        "in_stock": sum(s.quantity for s in p.stock),
    }


def stock(s: StockItem, today: date | None = None) -> dict:
    days = (s.expires_on - (today or date.today())).days if s.expires_on else None
    return {
        "id": s.id,
        "product_id": s.product_id,
        "product_name": s.product.name,
        "icon": s.product.icon,
        "category": s.product.category,
        "place_id": s.place_id,
        "place_name": s.place.name,
        "quantity": s.quantity,
        "unit": s.unit,
        "expires_on": s.expires_on.isoformat() if s.expires_on else None,
        "days_left": days,
        "opened_on": s.opened_on.isoformat() if s.opened_on else None,
        "colour": s.product.colour,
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
    }


def aisle(a: Aisle) -> dict:
    return {
        "id": a.id,
        "chain_id": a.chain_id,
        "store_id": a.store_id,
        "name": a.name,
        "position": a.position,
        "categories": list(a.categories or []),
    }


def placement(p: ItemPlacement) -> dict:
    return {"id": p.id, "chain_id": p.chain_id, "store_id": p.store_id, "item": p.item, "aisle_name": p.aisle_name}


def chain(c: StoreChain) -> dict:
    return {"id": c.id, "name": c.name, "colour": c.colour, "stores": [store(s) for s in c.stores]}


def entry(e: ListEntry) -> dict:
    return {
        "id": e.id,
        "list_id": e.list_id,
        "product_id": e.product_id,
        "name": e.name,
        "note": e.note,
        "category": e.category,
        "done": e.done,
        "reason": e.reason,
        "chain_id": e.chain_id,
        "chain_name": e.chain.name if e.chain else None,
    }


def shopping_list(sl: ShoppingList) -> dict:
    return {
        "id": sl.id,
        "name": sl.name,
        "position": sl.position,
        "auto_store": sl.auto_store,
        "open_count": sum(1 for e in sl.entries if not e.done),
    }
