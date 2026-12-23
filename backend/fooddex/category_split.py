"""Once per household: the broad starter categories split so that each holds one kind of thing.

"Fruit and veg" became Fruit and Vegetables, "Spices and sauces" became Spices, Sauces, Oil and vinegar, ...
category_split.json says where the items of each new category were before (`from`), which new categories an
aisle that held an old one needs so it still holds the same items (`aisles`), and the aisles the built-in
chains had until then (`layouts`).

- Starter items follow the catalog with their products and entries, also ones the household edited, as long
  as they were still in the category they came in.
- The household's own items and products follow the starter item in their name; the rest stay where they
  are, and an old category still in use becomes the household's own.
- A built-in chain nobody changed gets the new aisles; a changed one keeps its own, and the app offers the
  new ones (`StoreChain.new_layout`).
"""

import json
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from fooddex import categories
from fooddex.models import (
    Aisle,
    BuiltinChainSeen,
    Category,
    ItemPlacement,
    ItemType,
    ListEntry,
    Product,
    Store,
    StoreChain,
)

_DATA = json.loads((Path(__file__).parent / "category_split.json").read_text(encoding="utf-8"))
FROM: dict[str, list[str]] = _DATA["from"]
AISLES: dict[str, list[str]] = _DATA["aisles"]
LAYOUTS: list[list[list]] = _DATA["layouts"]
SEEN = "categories:split"  # in builtin_chains_seen, next to the other parts added once


def _old_names() -> set[str]:
    """The categories that are no longer starter ones, with those only the old aisles named ("Paint")."""
    used = set(AISLES) | {c for layout in LAYOUTS for _, cats in layout for c in cats}
    return used - {item["key"] for item in categories.STARTER}


def run(s: Session, new_household: bool) -> None:
    if s.scalar(select(BuiltinChainSeen).where(BuiltinChainSeen.key == SEEN)) is not None:
        return
    s.add(BuiltinChainSeen(key=SEEN))
    if not new_household:
        _items(s)
        _aisles(s)
        s.flush()
        _order(s)
        _old_rows(s)
    s.flush()


def _items(s: Session) -> None:
    from fooddex.catalog import ITEMS
    from fooddex.off import category_from_tags
    from fooddex.services import item_key, move_type, type_in_name

    catalog = {i["key"]: i for i in ITEMS}
    by_name: dict[str, ItemType] = {}
    for t in s.scalars(select(ItemType)):
        for n in (t.name_de, t.name_en):
            by_name.setdefault(item_key(n), t)
        item = catalog.get(t.key or "")
        if item is None:
            continue
        if t.category in FROM.get(item["category"], []):
            move_type(t, item["category"])
            t.category = item["category"]
        if t.category == item["category"] and t.subcategory is None:
            t.subcategory = item.get("subcategory")
    s.flush()
    # What is not a starter item goes by the starter item in its name ("Spaghetti 500 g"), or stays.
    old = _old_names()
    starter = [t for t in s.scalars(select(ItemType).where(ItemType.key.is_not(None)))]

    def guess(o: ItemType | Product | ListEntry, name: str) -> str | None:
        t = type_in_name(starter, name)
        return t.category if t is not None and o.category in FROM.get(t.category, []) else None

    for t in s.scalars(select(ItemType).where(ItemType.key.is_(None), ItemType.category.in_(old))):
        if new := guess(t, t.name_de) or guess(t, t.name_en):
            move_type(t, new)
            t.category = new
    for p in s.scalars(select(Product).where(Product.type_id.is_(None), Product.category.in_(old))):
        new = category_from_tags(p.off_categories or [])
        p.category = new if p.category in FROM.get(new, []) else guess(p, p.name) or p.category
    s.flush()
    # Also the ones bought before: they come back from "Recently bought".
    for e in s.scalars(select(ListEntry)):
        t = e.type or by_name.get(item_key(e.name))
        if t is not None and e.category != t.category and e.category in FROM.get(t.category, []):
            e.category = t.category
        elif t is None and e.category in old:
            e.category = guess(e, e.name) or e.category


def _aisles(s: Session) -> None:
    from fooddex.builtin_stores import CHAINS, apply_layout

    replaced: set[int] = set()
    shipped = {c["key"]: c["aisles"] for c in CHAINS}
    for chain in s.scalars(select(StoreChain).where(StoreChain.builtin_key.is_not(None))):
        if not shipped.get(chain.builtin_key or ""):
            continue
        if _unchanged(s, chain):
            apply_layout(s, chain)
            replaced.add(chain.id)
        else:
            chain.new_layout = True
    s.flush()
    owners: dict[tuple, list[Aisle]] = {}
    for a in s.scalars(select(Aisle).order_by(Aisle.position, Aisle.id)):
        if a.chain_id not in replaced:
            owners.setdefault((a.chain_id, a.store_id), []).append(a)
    for aisles in owners.values():
        taken = {c for a in aisles for c in a.categories or []}
        for a in aisles:
            new: list[str] = []
            for c in a.categories or []:
                new.append(c)
                for n in AISLES.get(c, []):
                    if n not in taken:
                        taken.add(n)
                        new.append(n)
            if new != list(a.categories or []):
                a.categories = new


def _unchanged(s: Session, chain: StoreChain) -> bool:
    aisles = s.scalars(select(Aisle).where(Aisle.chain_id == chain.id).order_by(Aisle.position, Aisle.id)).all()
    if any(a.tags for a in aisles) or [[a.name, list(a.categories or [])] for a in aisles] not in LAYOUTS:
        return False
    branches = select(Store.id).where(Store.chain_id == chain.id, Store.own_aisles.is_(False))
    placed = (ItemPlacement.chain_id == chain.id) | ItemPlacement.store_id.in_(branches)
    return s.scalar(select(ItemPlacement.id).where(placed).limit(1)) is None


def _order(s: Session) -> None:
    """The new categories go where the one they came from was, not to the end."""
    rows = list(s.scalars(select(Category).where(Category.parent.is_(None)).order_by(Category.position, Category.id)))
    by_key = {c.key: c for c in rows}
    after: dict[str, list[Category]] = {}
    for item in categories.STARTER:
        home = next((k for k in FROM.get(item["key"], []) if item["key"] in AISLES.get(k, []) and k in by_key), None)
        if home:
            after.setdefault(home, []).append(by_key[item["key"]])
    moved = {c.id for group in after.values() for c in group}
    ordered = [x for c in rows if c.id not in moved for x in (c, *after.get(c.key, []))]
    for pos, c in enumerate(ordered):
        if c.position != pos:
            c.position = pos


def _old_rows(s: Session) -> None:
    """An old category nothing uses any more goes; one with the household's things in it is theirs now."""
    used: set[str] = set()
    for model in (Product, ItemType, ListEntry):
        used |= set(s.scalars(select(model.category).distinct()))  # type: ignore[attr-defined]
    for c in s.scalars(select(Category).where(Category.key.in_(_old_names()))):
        if c.key in used or c.customised:
            c.starter = False
            continue
        for a in s.scalars(select(Aisle)):
            if c.key in (a.categories or []):
                a.categories = [k for k in a.categories if k != c.key]
        s.delete(c)
