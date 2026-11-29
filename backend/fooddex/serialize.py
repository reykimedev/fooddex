from datetime import date

from fooddex.models import ListEntry, Place, Product, ShoppingList, StockItem, Store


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
    }


def store(s: Store) -> dict:
    return {
        "id": s.id,
        "list_id": s.list_id,
        "name": s.name,
        "branch": s.branch,
        "category_order": list(s.category_order or []),
        "latitude": s.latitude,
        "longitude": s.longitude,
    }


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
    }


def shopping_list(sl: ShoppingList) -> dict:
    return {
        "id": sl.id,
        "name": sl.name,
        "position": sl.position,
        "open_count": sum(1 for e in sl.entries if not e.done),
    }
