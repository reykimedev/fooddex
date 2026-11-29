"""The starter item types every household gets: Milk, Mustard, Toilet paper, ...

The items are in catalog.json: key, en, de, category, icon, colour, and off_tags, the Open Food Facts
category ids the type covers, most specific first. A scanned product lands in the type whose tag sits
deepest in its own category chain; items without tags (toilet paper, shampoo) match by name.
Keys never change once shipped: a household's renames, rules and hidden flags stay with them.
"""

import json
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from fooddex.models import ItemType
from fooddex.off import form_from_key

ITEMS: list[dict] = json.loads((Path(__file__).parent / "catalog.json").read_text(encoding="utf-8"))


# The fields a catalog update may change on a starter item the household has not edited.
CATALOG_FIELDS = ("name_en", "name_de", "category", "icon", "colour", "off_tags", "form")


def catalog_fields(item: dict) -> dict:
    return {
        "name_en": item["en"],
        "name_de": item["de"],
        "category": item["category"],
        "icon": item.get("icon"),
        "colour": item.get("colour"),
        "off_tags": item.get("off_tags", []),
        "form": item.get("form") or form_from_key(item["key"]),
    }


def sync_catalog(s: Session) -> int:
    """Add the starter types the database lacks (first start, or new ones in an update). Returns how many.

    Starter items the household never edited (`customised`) also take the catalog's newer names, icons,
    categories and tags; edited ones keep the household's version.
    """
    from fooddex.categories import sync_categories

    sync_categories(s)  # first, so the types' categories land on the starter rows
    have = {t.key: t for t in s.scalars(select(ItemType).where(ItemType.key.is_not(None)))}
    added = 0
    for item in ITEMS:
        if (t := have.get(item["key"])) is not None:
            if not t.customised:
                for k, v in catalog_fields(item).items():
                    if getattr(t, k) != v:
                        setattr(t, k, v)
            continue
        s.add(ItemType(key=item["key"], **catalog_fields(item)))
        added += 1
    s.flush()
    return added
