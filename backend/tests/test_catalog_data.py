"""The starter catalog file itself: unique keys and names, known categories, drawn icons."""

import re
from pathlib import Path

from fooddex.catalog import ITEMS, TAGS
from fooddex.categories import STARTER

ICONS = Path(__file__).resolve().parents[2] / "packages" / "core" / "src" / "icons.ts"


def test_every_item_has_a_starter_category_and_names():
    keys = {c["key"]: c for c in STARTER}
    for item in ITEMS:
        assert item["category"] in keys, item["key"]
        if item["category"] != "Other":  # "Other" is grey, its items keep a colour of their own
            assert item["colour"] == keys[item["category"]]["colour"], item["key"]
        if sub := item.get("subcategory"):
            parent, name = sub.split("/", 1)
            assert parent == item["category"], item["key"]
            assert name in [c["key"] for c in keys[parent]["subs"]], item["key"]
        assert item["en"].strip() and item["de"].strip(), item["key"]


def test_names_are_unique():
    for lang in ("en", "de"):
        names = [i[lang].lower() for i in ITEMS]
        assert len(names) == len(set(names)), [n for n in names if names.count(n) > 1]


def test_sub_categories_are_in_use_and_unique():
    used = {i.get("subcategory") for i in ITEMS}
    for c in STARTER:
        for lang in ("key", "de"):
            names = [x[lang].lower() for x in c["subs"]]
            assert len(names) == len(set(names)), c["key"]
        for x in c["subs"]:
            key = f"{c['key']}/{x['key']}"
            assert key in used and len(key) <= 60, key


def test_every_icon_is_drawn():
    drawn = set(re.findall(r'^  "([\w-]+)": "M', ICONS.read_text(encoding="utf-8"), re.M))
    used = {i["icon"] for i in ITEMS} | {c["icon"] for c in STARTER}
    assert used <= drawn, used - drawn


def test_starter_tags_are_known_and_named():
    for item in ITEMS:
        tags = item.get("tags", [])
        assert len(tags) == len(set(tags)), item["key"]
        assert set(tags) <= set(TAGS), (item["key"], set(tags) - set(TAGS))
    for t in TAGS.values():
        assert t["en"].strip() and t["de"].strip(), t["key"]
    used = {k for i in ITEMS for k in i.get("tags", [])}
    assert used == set(TAGS), set(TAGS) - used
    assert sum("tags" in i for i in ITEMS) > 0.95 * len(ITEMS)


def test_aliases_are_other_names():
    for item in ITEMS:
        for lang in ("en", "de"):
            aliases = [a.lower() for a in item.get(f"aliases_{lang}", [])]
            assert item[lang].lower() not in aliases, item["key"]
            assert all(a.strip() for a in aliases), item["key"]


def test_herbs_come_fresh_and_dried():
    by_key = {i["key"]: i for i in ITEMS}
    for herb in ("parsley", "basil", "dill", "rosemary", "thyme", "chives", "mint"):
        assert by_key[herb]["category"] != by_key[f"dried_{herb}"]["category"], herb


def test_the_household_basics_are_there():
    by_key = {i["key"]: i for i in ITEMS}
    assert by_key["cleaning_vinegar"]["de"] == "Reinigungsessig"
    assert by_key["spaghetti"]["tags"][0] == "pasta"
    assert by_key["salt"]["tags"] == ["salt", "spices"]
    for cat in ("Clothes", "Sport", "Tech", "Furniture", "Hobby", "Free time"):
        assert sum(i["category"] == cat for i in ITEMS) >= 10, cat
