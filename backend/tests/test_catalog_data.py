"""The starter catalog file itself: unique keys and names, known categories, drawn icons."""

import re
from pathlib import Path

from fooddex.catalog import ITEMS
from fooddex.categories import STARTER

ICONS = Path(__file__).resolve().parents[2] / "packages" / "core" / "src" / "icons.ts"


def test_every_item_has_a_starter_category_and_names():
    keys = {c["key"]: c for c in STARTER}
    for item in ITEMS:
        assert item["category"] in keys, item["key"]
        if item["category"] != "Other":  # "Other" is grey, its items keep a colour of their own
            assert item["colour"] == keys[item["category"]]["colour"], item["key"]
        assert item["en"].strip() and item["de"].strip(), item["key"]


def test_names_are_unique():
    for lang in ("en", "de"):
        names = [i[lang].lower() for i in ITEMS]
        assert len(names) == len(set(names)), [n for n in names if names.count(n) > 1]


def test_every_icon_is_drawn():
    drawn = set(re.findall(r'^  "([\w-]+)": "M', ICONS.read_text(encoding="utf-8"), re.M))
    used = {i["icon"] for i in ITEMS} | {c["icon"] for c in STARTER}
    assert used <= drawn, used - drawn


def test_the_household_basics_are_there():
    by_key = {i["key"]: i for i in ITEMS}
    assert by_key["cleaning_vinegar"]["de"] == "Reinigungsessig"
    for cat in ("Clothes", "Sport", "Tech", "Furniture", "Hobby", "Free time"):
        assert sum(i["category"] == cat for i in ITEMS) >= 10, cat
