"""A new own item starts in the category of the item it is most like (fooddex.similar_item)."""

import json
from pathlib import Path

from sqlalchemy import delete, select

from fooddex.catalog import ITEMS, catalog_fields, sync_catalog
from fooddex.models import BuiltinChainSeen, ItemType
from fooddex.similar_item import SEEN, similar_item

# The same cases run on the phone (packages/core/src/similarItem.test.ts).
CASES = json.loads((Path(__file__).parents[2] / "packages/core/src/similarItem.cases.json").read_text(encoding="utf-8"))


def test_shared_cases():
    items = [ItemType(key=i["key"], **catalog_fields(i)) for i in ITEMS]
    items += [ItemType(name_de=o["name"], name_en=o["name"], category=o["category"]) for o in CASES["own"]]
    for name, category in CASES["cases"]:
        t = similar_item(items, name)
        assert (t.category if t else None) == category, name


def test_new_item_without_a_category(client):
    made = client.post("/api/types", json={"name_de": "Erdbeerjoghurt"}).get_json()
    assert (made["category"], made["subcategory"]) == ("Dairy", "Dairy/Yogurt")
    assert made["icon"] == next(i["icon"] for i in ITEMS if i["en"] == "Yogurt")
    # Chosen by hand: it stays, also Other.
    kept = client.post("/api/types", json={"name_de": "Kirschjoghurt", "category": "Other"}).get_json()
    assert kept["category"] == "Other"


def test_name_typed_on_the_list(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    # Apps from before send the Other they gave it themselves.
    for name, sent in (("Mangojoghurt", {}), ("Kokosjoghurt", {"category": "Other"})):
        e = client.post(f"/api/lists/{lid}/entries", json={"name": name, **sent}).get_json()
        assert e["category"] == "Dairy"
        assert client.get(f"/api/types/{e['type_id']}").get_json()["category"] == "Dairy"


def test_items_already_in_other_move_once(app):
    with app.extensions["fooddex_db"].session(1) as s:
        s.execute(delete(BuiltinChainSeen).where(BuiltinChainSeen.key == SEEN))
        for name, category in (("Erdbeerjoghurt", "Other"), ("Krimskrams", "Other"), ("Kirschjoghurt", "Sweets")):
            s.add(ItemType(name_de=name, name_en=name, category=category))
        s.flush()

        def now():
            return {t.name_de: t.category for t in s.scalars(select(ItemType).where(ItemType.key.is_(None)))}

        sync_catalog(s)
        assert now() == {"Erdbeerjoghurt": "Dairy", "Krimskrams": "Other", "Kirschjoghurt": "Sweets"}
        # Put back by hand: the next start leaves it there.
        s.scalar(select(ItemType).where(ItemType.name_de == "Erdbeerjoghurt")).category = "Other"
        sync_catalog(s)
        assert now()["Erdbeerjoghurt"] == "Other"
