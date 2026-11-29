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


def sync_catalog(s: Session) -> int:
    """Add the starter types the database lacks (first start, or new ones in an update). Returns how many."""
    have = set(s.scalars(select(ItemType.key).where(ItemType.key.is_not(None))))
    added = 0
    for item in ITEMS:
        if item["key"] in have:
            continue
        s.add(
            ItemType(
                key=item["key"],
                name_en=item["en"],
                name_de=item["de"],
                category=item["category"],
                icon=item.get("icon"),
                colour=item.get("colour"),
                off_tags=item.get("off_tags", []),
                form=item.get("form") or form_from_key(item["key"]),
            )
        )
        added += 1
    s.flush()
    return added
