"""Once per household: the broad starter categories split so that each holds one kind of thing.

"Fruit and veg" became Fruit and Vegetables, "Spices and sauces" became Spices, Sauces, Oil, Vinegar, ...
It came in two rounds: the second also took apart the pairs the first had kept ("Tins and jars" is Tins and
Jars) and the sub-categories holding two things. A household from before either round goes straight to the
categories of today, so category_split.json covers both: where the items of each category were before
(`from`), which new categories an aisle that held an old one needs so it still holds the same items
(`aisles`), and the aisles the built-in chains had until then (`layouts`).

- Starter items follow the catalog with their products and entries, also ones the household edited, unless
  it had put them in a category that still exists.
- The household's own items and products follow the starter item in their name. The rest go to the first
  half of a pair ("Tins and jars" to Tins), unless the household edited that category; other old categories
  ("Snacks") keep them and become the household's own.
- One of the household's own categories named like a starter one ("Dosen") is merged into it.
- A built-in chain nobody changed gets the new aisles; a changed one keeps its own, and the app offers the
  new ones (`StoreChain.new_layout`). The same happened again when the sections became those of a real shop
  instead of one for each category (`SECTIONS`).

A third round (`FINER`) took more kinds out of categories that stay: Wine and Beer out of Alcohol, Fresh meat out of
Meat, Condiments out of Sauces, and Asian, Mexican, Oriental and International out of several.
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
# The third round: starter items whose category changed with the one they were in, and what an aisle needs to keep them.
FINER_ITEMS: dict[str, str] = _DATA["finer_items"]
FINER_AISLES: dict[str, list[str]] = _DATA["finer_aisles"]
SEEN = "categories:split2"  # in builtin_chains_seen, next to the other parts added once
SECTIONS = "sections:shop"
FINER = "categories:finer"


def _old_names() -> set[str]:
    """The categories and sub-categories that are no longer starter ones, with those only the old aisles named."""
    used = set(AISLES) | {c for layout in LAYOUTS for _, cats in layout for c in cats}
    return used - _starter_keys()


def _starter_keys() -> set[str]:
    subs = {categories.sub_key(item["key"], x["key"]) for item in categories.STARTER for x in item["subs"]}
    return subs | {item["key"] for item in categories.STARTER}


def run(s: Session, new_household: bool) -> None:
    from fooddex.sync import reload_phones

    seen = set(s.scalars(select(BuiltinChainSeen.key).where(BuiltinChainSeen.key.in_((SEEN, SECTIONS, FINER)))))
    s.add_all(BuiltinChainSeen(key=k) for k in (SEEN, SECTIONS, FINER) if k not in seen)
    if not new_household and len(seen) < 3:
        # Again also when only the sections are new: a phone may have brought an old category back since.
        _items(s, FROM if SEEN not in seen else {})
        replaced = _layouts(s)
        if SEEN not in seen:
            _aisles(s, replaced)
            s.flush()
            _order(s)
        s.flush()
        if FINER not in seen:
            _finer(s, replaced)
            s.flush()
        _old_rows(s)
        s.flush()
        _same_names(s)
        s.flush()
        # The first split ran without telling the phones (its writes were not counted), so they catch up here.
        reload_phones(s)
    s.flush()


def _items(s: Session, moved: dict[str, list[str]]) -> None:
    """`moved` is FROM the first time; later only what is still in an old category moves."""
    from fooddex.catalog import ITEMS
    from fooddex.off import category_from_tags
    from fooddex.services import item_key, move_type, type_in_name

    catalog = {i["key"]: i for i in ITEMS}
    old = _old_names()
    by_name: dict[str, ItemType] = {}
    for t in s.scalars(select(ItemType)):
        for n in (t.name_de, t.name_en):
            by_name.setdefault(item_key(n), t)
        item = catalog.get(t.key or "")
        if item is None:
            continue
        if t.category in old or t.category in moved.get(item["category"], []):
            move_type(t, item["category"])
            t.category = item["category"]
        if t.category == item["category"] and (t.subcategory is None or t.subcategory in old):
            t.subcategory = item.get("subcategory")
    s.flush()
    # What is not a starter item goes by the starter item in its name ("Spaghetti 500 g"), or stays.
    starter = [t for t in s.scalars(select(ItemType).where(ItemType.key.is_not(None)))]

    def guess(o: ItemType | Product | ListEntry, name: str) -> str | None:
        t = type_in_name(starter, name)
        return t.category if t is not None and (o.category in old or o.category in moved.get(t.category, [])) else None

    for t in s.scalars(select(ItemType).where(ItemType.key.is_(None), ItemType.category.in_(old))):
        to = AISLES.get(t.subcategory or "", [])
        # Its sub-category says it when all of that went to one place ("Rice and grains/Rice").
        new = to[0].split("/")[0] if len({n.split("/")[0] for n in to}) == 1 else None
        if new := new or guess(t, t.name_de) or guess(t, t.name_en):
            move_type(t, new)
            t.category = new
            t.subcategory = to[0] if len(to) == 1 and "/" in to[0] else None
    for t in s.scalars(select(ItemType).where(ItemType.subcategory.in_(old))):
        to = AISLES.get(t.subcategory or "", [])
        if len(to) == 1 and to[0].startswith(f"{t.category}/"):
            t.subcategory = to[0]
    for p in s.scalars(select(Product).where(Product.type_id.is_(None), Product.category.in_(old))):
        new = category_from_tags(p.off_categories or [])
        p.category = new if p.category in moved.get(new, []) else guess(p, p.name) or p.category
    s.flush()
    # Also the ones bought before: they come back from "Recently bought".
    for e in s.scalars(select(ListEntry)):
        t = e.type or by_name.get(item_key(e.name))
        if (
            t is not None
            and e.category != t.category
            and (e.category in old or e.category in moved.get(t.category, []))
        ):
            e.category = t.category
        elif t is None and e.category in old:
            e.category = guess(e, e.name) or e.category
    _halve_pairs(s, old)


def successor(old: str) -> str | None:
    """The category that takes what was in a retired one and says no more: the first half of a pair, if it is one."""
    if old not in _old_names():
        return None
    tops = [n for n in AISLES.get(old, []) if "/" not in n]
    half = old.split(" and ")[0]
    return half if half in tops else next(iter(tops), None)


def _halve_pairs(s: Session, old: set[str]) -> None:
    """What nothing could place leaves the pairs too, so that none is left over."""
    from fooddex.services import move_type

    kept = set(s.scalars(select(Category.key).where(Category.customised, Category.parent.is_(None))))
    first = {k: successor(k) for k in old - kept if " and " in k and "/" not in k and AISLES.get(k)}
    s.flush()
    for t in s.scalars(select(ItemType).where(ItemType.category.in_(first))):
        new = first[t.category]
        move_type(t, new)
        t.category = new
        if t.subcategory in old:
            t.subcategory = None
    for model in (Product, ListEntry):
        for o in s.scalars(select(model).where(model.category.in_(first))):  # type: ignore[attr-defined]
            o.category = first[o.category]


def _layouts(s: Session) -> set[int]:
    """The new aisles for the built-in chains nobody changed (returned), offered to the others."""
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
    return replaced


def _aisles(s: Session, replaced: set[int]) -> None:
    """The aisles that stay get the categories their old ones were split into."""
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
    if (
        any(a.tags or a.item_order for a in aisles)
        or [[a.name, list(a.categories or [])] for a in aisles] not in LAYOUTS
    ):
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


def _finer(s: Session, replaced: set[int]) -> None:
    from fooddex.catalog import ITEMS
    from fooddex.services import move_type

    catalog = {i["key"]: i for i in ITEMS}
    subs = {k: v[0] for k, v in FINER_AISLES.items() if "/" in k}
    for t in s.scalars(select(ItemType)):
        if t.key in FINER_ITEMS and t.category == FINER_ITEMS[t.key]:
            new, sub = catalog[t.key]["category"], catalog[t.key].get("subcategory")
        elif t.subcategory in subs:
            new = subs[t.subcategory].split("/")[0]
            sub = subs[t.subcategory] if "/" in subs[t.subcategory] else None
        else:
            continue
        move_type(t, new)
        t.category, t.subcategory = new, sub
    s.flush()
    for e in s.scalars(select(ListEntry).where(ListEntry.done)):  # the open ones went with their item
        if e.type is not None and e.category == FINER_ITEMS.get(e.type.key or ""):
            e.category = e.type.category
    for c in s.scalars(select(Category).where(Category.key.in_(subs))):
        s.delete(c)
    owners: dict[tuple, list[Aisle]] = {}
    for a in s.scalars(select(Aisle).order_by(Aisle.position, Aisle.id)):
        if a.chain_id not in replaced:
            owners.setdefault((a.chain_id, a.store_id), []).append(a)
    for aisles in owners.values():
        taken = {c for a in aisles for c in a.categories or []}
        for a in aisles:
            new_cats: list[str] = []
            for c in a.categories or []:
                add = [n for n in FINER_AISLES.get(c, []) if n not in taken]
                taken.update(add)
                new_cats += add if c in subs else [c, *add]
            if new_cats != list(a.categories or []):
                a.categories = new_cats
    # The new categories go after the one they follow in the starter set, not to the end.
    rows = list(s.scalars(select(Category).where(Category.parent.is_(None)).order_by(Category.position, Category.id)))
    by_key = {c.key: c for c in rows}
    fresh = {n.split("/")[0] for v in FINER_AISLES.values() for n in v} - {k.split("/")[0] for k in FINER_AISLES}
    keys = [item["key"] for item in categories.STARTER]
    for before, key in zip(keys, keys[1:], strict=False):
        if key in fresh and key in by_key and before in by_key:
            rows.remove(by_key[key])
            rows.insert(rows.index(by_key[before]) + 1, by_key[key])
    for pos, c in enumerate(rows):
        if c.position != pos:
            c.position = pos


def _same_names(s: Session) -> None:
    """The household had made "Dosen" itself before Fooddex brought one: two with one name become one."""
    rows = list(s.scalars(select(Category).order_by(Category.id)))
    starter = {(c.parent, n.strip().lower()): c for c in rows if c.starter for n in (c.name_en, c.name_de)}
    for c in rows:
        if c.starter or c.parent is not None:
            continue
        same = starter.get((None, c.name_de.strip().lower())) or starter.get((None, c.name_en.strip().lower()))
        if same is not None:
            same.hidden = same.hidden and c.hidden
            categories.remove(s, c, into=same)


def _old_rows(s: Session) -> None:
    """An old category nothing uses any more goes; one with the household's things in it is theirs now."""
    used: set[str] = set()
    for model in (Product, ItemType, ListEntry):
        used |= set(s.scalars(select(model.category).distinct()))  # type: ignore[attr-defined]
    used |= {k for k in s.scalars(select(ItemType.subcategory).distinct()) if k}
    # A sub-category that stays (in use, or the household's own) keeps its category.
    gone = _old_names()
    subs = s.scalars(select(Category).where(Category.parent.in_(gone)))
    used |= {c.parent for c in subs if c.key in used or c.customised or not c.starter}
    for c in s.scalars(select(Category).where(Category.key.in_(gone))):
        if c.key in used or c.customised:
            c.starter = False
            continue
        for a in s.scalars(select(Aisle)):
            if c.key in (a.categories or []):
                a.categories = [k for k in a.categories if k != c.key]
        s.delete(c)
