"""The broad starter categories split into one-kind ones, on a household from before (fooddex.category_split)."""

import subprocess
import sys

import pytest
from sqlalchemy import delete, select

from fooddex.builtin_stores import CHAINS, sync_builtin_chains
from fooddex.catalog import sync_catalog
from fooddex.categories import STARTER
from fooddex.category_split import AISLES, FINER, FINER_AISLES, FROM, LAYOUTS, SECTIONS, SEEN
from fooddex.models import (
    Aisle,
    BuiltinChainSeen,
    Category,
    ItemPlacement,
    ItemType,
    ListEntry,
    Product,
    ShoppingList,
    StoreChain,
)
from fooddex.sync import cursor, pull


@pytest.fixture
def old(app):
    """Household 1 as it was before the split: old categories, items in them, two chains with the old aisles."""
    with app.extensions["fooddex_db"].session(1) as s:
        for model in (ListEntry, Product, ItemType, Category, Aisle, BuiltinChainSeen, StoreChain):
            s.execute(delete(model))
        for k, key in enumerate(["Fruit and veg", "Dairy", "Pasta and rice", "Tins and jars", "Snacks", "Other"]):
            s.add(Category(key=key, name_en=key, name_de=key, position=k, starter=True))
        s.flush()
        for key, name, cat, edited in [
            ("spaghetti", "Spaghetti", "Pasta and rice", False),
            ("pasta_sauce", "Pasta sauce", "Tins and jars", True),
            ("cheese", "Cheese", "Dairy", False),
            ("milk", "Milk", "Dairy", False),
            ("apples", "Apples", "Drinks", True),  # the household put it there
        ]:
            s.add(ItemType(key=key, name_en=name, name_de=name, category=cat, customised=edited))
        s.add(ItemType(name_en="Grandma's secret", name_de="Omas Geheimnis", category="Snacks"))
        for key in ("migros", "coop"):
            chain = StoreChain(name=key.title(), builtin_key=key)
            s.add_all([chain, BuiltinChainSeen(key=key)])
            s.flush()
            for pos, (name, cats) in enumerate(LAYOUTS[0]):
                s.add(Aisle(chain_id=chain.id, name=name, position=pos, categories=cats))
        s.flush()
        s.scalar(select(Aisle).where(Aisle.chain_id == chain.id, Aisle.position == 5)).name = "My pasta aisle"
        yield s


def types(s):
    return {t.key or t.name_en: t for t in s.scalars(select(ItemType))}


def test_items_products_and_entries_move(old):
    s = old
    lst = ShoppingList(name="Groceries")
    s.add(lst)
    s.flush()
    t = types(s)
    s.add(Product(name="Barilla Spaghetti", category="Pasta and rice", type_id=t["spaghetti"].id))
    s.add(Product(name="Emmi Cheese 200 g", category="Dairy"))
    s.add(Product(name="Bag of crisps", category="Snacks", off_categories=["en:snacks", "en:crisps"]))
    s.add(ListEntry(list_id=lst.id, name="Spaghetti", type_id=t["spaghetti"].id, category="Pasta and rice", done=True))
    s.add(ListEntry(list_id=lst.id, name="Bananas 1 kg", category="Fruit and veg"))
    s.flush()
    sync_catalog(s)
    t = types(s)
    assert (t["spaghetti"].category, t["spaghetti"].subcategory) == ("Pasta", "Pasta/Long pasta")
    assert (t["pasta_sauce"].category, t["pasta_sauce"].subcategory) == ("Sauces", "Sauces/Pasta sauces")
    assert t["cheese"].category == "Cheese" and t["milk"].category == "Dairy"
    assert t["apples"].category == "Drinks"
    assert t["Grandma's secret"].category == "Savoury snacks"  # shown as "Snacks", so one, not two
    got = {p.name: p.category for p in s.scalars(select(Product))}
    assert got == {"Barilla Spaghetti": "Pasta", "Emmi Cheese 200 g": "Dairy", "Bag of crisps": "Savoury snacks"}
    assert {e.name: e.category for e in s.scalars(select(ListEntry))} == {"Spaghetti": "Pasta", "Bananas 1 kg": "Fruit"}


def test_old_categories_go_or_become_the_households(old):
    s = old
    sync_catalog(s)
    rows = s.scalars(select(Category).where(Category.parent.is_(None)).order_by(Category.position)).all()
    keys = [c.key for c in rows]
    assert "Fruit and veg" not in keys and "Pasta and rice" not in keys
    # The household's own item in the old "Snacks" is in the starter one shown under that name now.
    assert "Snacks" not in keys and [c.name_en for c in rows].count("Snacks") == 1
    # New ones stand where the old one was.
    assert keys[:2] == ["Fruit", "Vegetables"] and keys.index("Cheese") < keys.index("Pasta") < keys.index("Sweets")
    # Once only: moving an item back sticks.
    types(s)["pasta_sauce"].category = "Tins"
    s.flush()
    sync_catalog(s)
    assert types(s)["pasta_sauce"].category == "Tins"
    assert s.get(BuiltinChainSeen, (1, SEEN)) is not None


def test_unchanged_stores_get_the_new_aisles_and_changed_ones_the_offer(old):
    s = old
    sync_catalog(s)
    sync_builtin_chains(s)
    chains = {c.builtin_key: c for c in s.scalars(select(StoreChain))}

    def aisles(key):
        q = select(Aisle).where(Aisle.chain_id == chains[key].id).order_by(Aisle.position)
        return [[a.name, a.categories] for a in s.scalars(q)]

    assert aisles("migros") == next(c["aisles"] for c in CHAINS if c["key"] == "migros")
    assert not chains["migros"].new_layout and chains["coop"].new_layout
    mine = dict(aisles("coop"))["My pasta aisle"]
    assert mine == ["Pasta", "Rice", "Grains", "Pulses", "Sauces/Pasta sauces", "Tins", "Jars"]


def test_the_pairs_of_the_first_split_are_taken_apart(old):
    s = old
    for key in ("Tins and jars", "Rice and grains"):
        if key != "Tins and jars":
            s.add(Category(key=key, name_en=key, name_de=key, position=9, starter=True))
        for name in ("Tinned fish", "Pickles and olives") if key == "Tins and jars" else ("Rice",):
            s.add(Category(key=f"{key}/{name}", parent=key, name_en=name, name_de=name, position=0, starter=True))
    s.flush()
    s.add(ItemType(key="tuna", name_en="Tuna", name_de="Thunfisch", category="Tins and jars", customised=True))
    s.add(ItemType(key="olives", name_en="Olives", name_de="Oliven", category="Tins and jars"))
    s.add(ItemType(name_en="Mochi", name_de="Mochi", category="Rice and grains"))
    s.flush()
    t = types(s)
    t["tuna"].subcategory = "Tins and jars/Tinned fish"
    t["olives"].subcategory = "Tins and jars/Pickles and olives"
    t["Mochi"].subcategory = "Rice and grains/Rice"
    s.flush()
    sync_catalog(s)
    t = types(s)
    assert (t["tuna"].category, t["tuna"].subcategory) == ("Tins", "Tins/Tinned fish")
    assert (t["olives"].category, t["olives"].subcategory) == ("Jars", "Jars/Olives")
    assert (t["Mochi"].category, t["Mochi"].subcategory) == ("Rice", None)
    left = set(s.scalars(select(Category.key)))
    assert not {k for k in left if k.startswith(("Tins and jars", "Rice and grains"))}


def test_nothing_is_left_in_a_pair(old):
    s = old
    s.add(ItemType(name_en="Grandpa's lunch", name_de="Opas Znüni", category="Tins and jars"))
    s.add(ItemType(name_en="Bath toy", name_de="Quietscher", category="Bathroom and pharmacy"))
    s.flush()
    sync_catalog(s)
    t = types(s)
    assert t["Grandpa's lunch"].category == "Tins"
    assert t["Bath toy"].category == "Body care"
    assert not [k for k in s.scalars(select(Category.key)) if " and " in k]


def test_phones_that_synced_before_reload_everything(old):
    s = old
    s.add(ItemType(name_en="Mochi", name_de="Mochi", category="Baking"))
    s.flush()
    before, _ = cursor(s)
    s.commit()
    sync_catalog(s)
    s.commit()
    res = pull(s, before)
    assert res["cursor"] > before and res["reset"]
    assert "Fruit" in {c["key"] for c in res["changes"]["categories"]}
    assert not pull(s, res["cursor"])["reset"]


def test_the_migrate_command_counts_its_writes_for_the_phones():
    code = "import sys, fooddex.households; sys.exit('fooddex.sync' not in sys.modules)"
    assert subprocess.run([sys.executable, "-c", code], check=False).returncode == 0


def test_a_category_of_its_own_with_a_starter_name_is_merged(old):
    s = old
    s.add(Category(key="Dosen", name_en="Dosen", name_de="Dosen", position=9))
    s.flush()
    s.add(ItemType(name_en="Grandpa's lunch", name_de="Opas Znüni", category="Dosen"))
    s.flush()
    sync_catalog(s)
    assert types(s)["Grandpa's lunch"].category == "Tins"
    names = [c.name_de.lower() for c in s.scalars(select(Category).where(Category.parent.is_(None)))]
    assert len(names) == len(set(names))


def test_one_section_for_each_category_becomes_a_real_shop(old):
    s = old
    sync_catalog(s)
    s.delete(s.get(BuiltinChainSeen, (1, SECTIONS)))
    chain = s.scalar(select(StoreChain).where(StoreChain.builtin_key == "migros"))
    for a in s.scalars(select(Aisle).where(Aisle.chain_id == chain.id)):
        s.delete(a)
    s.flush()
    single = next(x for x in LAYOUTS if x[0] == ["Fruit", ["Fruit"]] and "Alcohol" not in [a[0] for a in x])
    s.add_all(Aisle(chain_id=chain.id, name=n, position=k, categories=c) for k, (n, c) in enumerate(single))
    own = types(s)["Grandma's secret"]
    own.category = "Baking"  # a move by the household after the split stays
    s.flush()
    sync_catalog(s)
    rows = s.scalars(select(Aisle).where(Aisle.chain_id == chain.id).order_by(Aisle.position))
    shipped = next(c["aisles"] for c in CHAINS if c["key"] == "migros")
    assert [[a.name, a.categories] for a in rows] == shipped
    assert not chain.new_layout and types(s)["Grandma's secret"].category == "Baking"


def test_wine_and_fresh_meat_come_out_of_the_categories_they_were_in(client, app):
    with app.extensions["fooddex_db"].session(1) as s:
        sync_builtin_chains(s)
        s.delete(s.get(BuiltinChainSeen, (1, FINER)))
        s.add(Category(key="Alcohol/Wine", parent="Alcohol", name_en="Wine", name_de="Wein", position=0, starter=True))
        s.flush()
        t = types(s)
        for key, category in (("wine", "Alcohol"), ("beef", "Meat"), ("curry_paste", "Sauces"), ("gin", "Hobby")):
            t[key].category, t[key].subcategory, t[key].customised = category, None, True
        s.add(ItemType(name_en="Grandpa's red", name_de="Opas Roter", category="Alcohol", subcategory="Alcohol/Wine"))
        chain = s.scalar(select(StoreChain).where(StoreChain.builtin_key == "coop"))
        for a in s.scalars(select(Aisle).where(Aisle.chain_id == chain.id)):
            s.delete(a)
        s.flush()
        s.add(Aisle(chain_id=chain.id, name="Cellar", position=0, categories=["Alcohol"]))
        s.flush()
        sync_catalog(s)
        t = types(s)
        assert (t["wine"].category, t["beef"].category, t["curry_paste"].category) == ("Wine", "Fresh meat", "Asian")
        assert t["gin"].category == "Hobby"  # the household put it there
        assert (t["Grandpa's red"].category, t["Grandpa's red"].subcategory) == ("Wine", None)
        cellar = s.scalar(select(Aisle).where(Aisle.name == "Cellar"))
        assert cellar.categories == ["Alcohol", "Wine", "Beer"] and chain.new_layout
        assert s.scalar(select(Category).where(Category.key == "Alcohol/Wine")) is None


def test_no_starter_category_or_section_holds_two_things():
    names = [n for c in STARTER for x in (c, *c["subs"]) for n in (x["key"], x["de"])]
    names += [a[0] for c in CHAINS for a in c["aisles"]]
    assert not [n for n in names if " and " in n or " und " in n or "," in n]


def test_a_placed_item_counts_as_changed(old):
    s = old
    migros = s.scalar(select(StoreChain).where(StoreChain.builtin_key == "migros"))
    s.add(ItemPlacement(chain_id=migros.id, item="milk", aisle_name="Drinks"))
    s.flush()
    sync_catalog(s)
    assert migros.new_layout


def test_the_offered_aisles_can_be_taken_or_declined(app, client):
    with app.extensions["fooddex_db"].session(1) as s:
        sync_builtin_chains(s)
    chains = {c["builtin_key"]: c for c in client.get("/api/chains").get_json()["chains"]}
    cid = chains["coop"]["id"]
    aisles = client.get(f"/api/chains/{cid}/aisles").get_json()["aisles"]
    for a in aisles[1:]:
        client.delete(f"/api/aisles/{a['id']}")
    client.put("/api/placements", json={"chain_id": cid, "item": "milk", "aisle_name": "Gone"})
    client.put("/api/placements", json={"chain_id": cid, "item": "eggs", "aisle_name": "Dairy"})
    assert client.post(f"/api/chains/{cid}/layout", json={"use": False}).get_json()["new_layout"] is False
    assert len(client.get(f"/api/chains/{cid}/aisles").get_json()["aisles"]) == 1
    assert client.post(f"/api/chains/{cid}/layout", json={"use": True}).status_code == 200
    res = client.get(f"/api/chains/{cid}/aisles").get_json()
    assert len(res["aisles"]) == 27 and [p["item"] for p in res["placements"]] == ["eggs"]
    own = client.post("/api/chains", json={"name": "Corner shop"}).get_json()
    assert client.post(f"/api/chains/{own['id']}/layout", json={"use": True}).status_code == 409


def test_every_new_category_has_an_aisle_to_go_to():
    new = {n for d in (AISLES, FINER_AISLES) for names in d.values() for n in names}
    assert {c for c in FROM if FROM[c]} - {"Baking", "Household"} <= {n.split("/")[0] for n in new}
