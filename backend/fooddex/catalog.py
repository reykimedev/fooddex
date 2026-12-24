"""The starter item types every household gets: Milk, Mustard, Toilet paper, ...

The items are in catalog.json: key, en, de, category, subcategory, icon, colour, tags (keys of
catalog_tags.json, the main one first), aliases_en and aliases_de (other names search finds), and
off_tags, the Open Food Facts category ids the type covers, most specific first. A scanned product lands
in the type whose tag sits deepest in its own category chain; items without off_tags (toilet paper,
shampoo) match by name.
Keys never change once shipped: a household's renames, rules and hidden flags stay with them.
"""

import json
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from fooddex.models import BuiltinChainSeen, ItemType
from fooddex.off import form_from_key

ITEMS: list[dict] = json.loads((Path(__file__).parent / "catalog.json").read_text(encoding="utf-8"))
# The starter tags items are grouped and found by (Pasta, Swiss cheese, Cleaning), in chip order.
TAGS: dict[str, dict] = {
    t["key"]: t for t in json.loads((Path(__file__).parent / "catalog_tags.json").read_text(encoding="utf-8"))
}


# The fields a catalog update may change on a starter item the household has not edited.
CATALOG_FIELDS = ("name_en", "name_de", "category", "subcategory", "icon", "colour", "off_tags", "form")
NAMED = "items:named_like_default"  # in builtin_chains_seen, next to the other parts done once
# Fields only the catalog sets: they follow every update, also on items the household edited.
CATALOG_ONLY = ("catalog_tags", "aliases")


def catalog_fields(item: dict) -> dict:
    return {
        "name_en": item["en"],
        "name_de": item["de"],
        "category": item["category"],
        "subcategory": item.get("subcategory"),
        "icon": item.get("icon"),
        "colour": item.get("colour"),
        "off_tags": item.get("off_tags", []),
        "form": item.get("form") or form_from_key(item["key"]),
        # The main tag first; each with its names, so the apps show them offline too.
        "catalog_tags": [dict(TAGS[k]) for k in item.get("tags", [])],
        "aliases": [*item.get("aliases_en", []), *item.get("aliases_de", [])],
    }


def sync_catalog(s: Session) -> int:
    """Add the starter types the database lacks (first start, or new ones in an update). Returns how many.

    Starter items the household never edited (`customised`) also take the catalog's newer names, icons,
    categories and tags; edited ones keep the household's version. Starter tags and aliases follow on all.
    """
    from fooddex import category_split
    from fooddex.categories import sync_categories
    from fooddex.services import move_type

    sync_categories(s)  # first, so the types' categories land on the starter rows
    have = {t.key: t for t in s.scalars(select(ItemType).where(ItemType.key.is_not(None)))}
    own = _own_by_name(s)
    added = 0
    for item in ITEMS:
        if (t := have.get(item["key"])) is not None:
            for k, v in catalog_fields(item).items():
                if (not t.customised or k in CATALOG_ONLY) and getattr(t, k) != v:
                    if k == "category":
                        move_type(t, v)
                    setattr(t, k, v)
            continue
        if (t := _take_own(own, item)) is not None:
            _adopt(t, item)
            continue
        s.add(ItemType(key=item["key"], **catalog_fields(item)))
        added += 1
    s.flush()
    category_split.run(s, new_household=not have)
    _place_named(s, new_household=not have)
    return added


def _own_by_name(s: Session) -> dict[str, ItemType]:
    """The household's own items by either of their names, the longest-standing one first."""
    from fooddex.services import item_key

    out: dict[str, ItemType] = {}
    for t in s.scalars(select(ItemType).where(ItemType.key.is_(None)).order_by(ItemType.id)):
        for name in (t.name_de, t.name_en):
            out.setdefault(item_key(name), t)
    return out


def _take_own(own: dict[str, ItemType], item: dict) -> ItemType | None:
    """The household's own item that a new starter item names, so it does not show twice."""
    from fooddex.services import item_key

    for name in (item["de"], item["en"], *item.get("aliases_de", []), *item.get("aliases_en", [])):
        t = own.get(item_key(name))
        if t is not None and t.key is None:
            return t
    return None


def _adopt(t: ItemType, item: dict) -> None:
    """The own item becomes the starter item. It stays the same row, so its products, list entries and
    times listed stay with it; its colour and form stay when the catalog names none."""
    from fooddex.services import move_type

    fields = catalog_fields(item)
    fields = {k: v for k, v in fields.items() if v is not None or k not in ("colour", "form")}
    move_type(t, fields["category"])
    t.key = item["key"]
    for k, v in fields.items():
        setattr(t, k, v)


def _place_named(s: Session, new_household: bool) -> None:
    """Once per household: its own items named like a starter item ("Salad", "Ground beef") move to that
    item's category. They stay the household's own, next to it."""
    from fooddex.services import edit_type, item_key

    if s.scalar(select(BuiltinChainSeen).where(BuiltinChainSeen.key == NAMED)) is not None:
        return
    s.add(BuiltinChainSeen(key=NAMED))
    if new_household:
        return
    starter = list(s.scalars(select(ItemType).where(ItemType.key.is_not(None), ItemType.hidden.is_(False))))
    by_name: dict[str, ItemType] = {}
    for t in starter:
        for name in (t.name_de, t.name_en):
            by_name.setdefault(item_key(name), t)
    for t in starter:  # other names after all the real ones
        for name in t.aliases or []:
            by_name.setdefault(item_key(name), t)
    for t in s.scalars(select(ItemType).where(ItemType.key.is_(None), ItemType.hidden.is_(False))).all():
        like = by_name.get(item_key(t.name_de)) or by_name.get(item_key(t.name_en))
        if like is not None and (t.category, t.subcategory) != (like.category, like.subcategory):
            fields = {"category": like.category, "subcategory": like.subcategory, "icon": t.icon or like.icon}
            edit_type(t, fields)
    s.flush()
