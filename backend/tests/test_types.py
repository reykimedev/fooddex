"""Item types: generic items (Milk, Mustard) that scanned products group under."""

import httpx
import pytest

from fooddex import off
from fooddex.config import Settings
from tests.conftest import TEST_DB

MILK_TAGS = ["en:dairies", "en:milks", "en:uht-milks"]


def type_named(client, name):
    return next(t for t in client.get("/api/types").get_json() if name in (t["name_en"], t["name_de"]))


def stock(client, product, place, quantity=1):
    return client.post(
        "/api/stock", json={"product_id": product["id"], "place_id": place["id"], "quantity": quantity}
    ).get_json()


def use(client, item, amount=1):
    return client.post(f"/api/stock/{item['id']}/use", json={"amount": amount}).get_json()


def open_entries(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    groups = client.get(f"/api/lists/{lid}").get_json()["groups"]
    return [e for g in groups for e in g["entries"] if not e["done"]]


def test_starter_catalog_is_there(client):
    types = client.get("/api/types").get_json()
    assert len(types) >= 100
    milk = type_named(client, "Milk")
    assert milk["key"] == "milk" and milk["name_de"] == "Milch" and milk["category"] == "Dairy"
    assert "en:milks" in milk["off_tags"]
    assert "mustard" in [t["key"] for t in client.get("/api/types?q=senf").get_json()]


def test_search_finds_starter_tags_and_aliases(client):
    def keys(q):
        return [t["key"] for t in client.get(f"/api/types?q={q}").get_json()]

    pasta = keys("teigwaren")
    assert "spaghetti" in pasta and "penne" in pasta
    assert pasta.index("pasta") < pasta.index("spaghetti")  # the name match first
    assert "long_grain_rice" in keys("carolina")
    assert "macaroni" in keys("hörnli")
    assert "gruyere" in keys("kase")  # Käse, without the umlaut
    spaghetti = type_named(client, "Spaghetti")
    assert spaghetti["catalog_tags"][0] == {"key": "pasta", "en": "Pasta", "de": "Teigwaren"}
    salt = [t["key"] for t in client.get("/api/types?tag=Gewürze").get_json()]
    assert "salt" in salt and "cumin" in salt


def test_a_typed_other_name_is_the_item(client):
    lst = client.get("/api/lists").get_json()
    lid = lst[0]["id"] if lst else client.post("/api/lists", json={"name": "Groceries"}).get_json()["id"]
    sauce = client.post(f"/api/lists/{lid}/entries", json={"name": "tomato sauce"}).get_json()
    assert sauce["type_id"] == type_named(client, "Pasta sauce")["id"]
    assert "lettuce" in [t["key"] for t in client.get("/api/types?q=salad").get_json()]
    # A real name wins over another item's other name: Chips are crisps, not fries.
    chips = client.post(f"/api/lists/{lid}/entries", json={"name": "Chips"}).get_json()
    assert chips["type_id"] == type_named(client, "Crisps")["id"]


def test_starter_tags_follow_updates_on_edited_items(app, client, monkeypatch):
    from fooddex import catalog

    milk = type_named(client, "Milk")
    client.patch(f"/api/types/{milk['id']}", json={"name_de": "Kuhmilch"})
    items = [dict(i, aliases_en=["Moo juice"]) if i["key"] == "milk" else i for i in catalog.ITEMS]
    monkeypatch.setattr(catalog, "ITEMS", items)
    with app.extensions["fooddex_db"].session(1) as s:
        catalog.sync_catalog(s)
        s.commit()
    milk = type_named(client, "Kuhmilch")
    assert "Moo juice" in milk["aliases"] and milk["name_de"] == "Kuhmilch"


def test_catalog_sync_adds_only_missing_keys(app):
    from fooddex.catalog import ITEMS, sync_catalog

    db = app.extensions["fooddex_db"]
    with db.session(1) as s:
        assert sync_catalog(s) == 0
    assert len({i["key"] for i in ITEMS}) == len(ITEMS)


def test_new_starter_item_takes_over_the_own_item_of_that_name(app, client, monkeypatch):
    from fooddex import catalog
    from fooddex.models import ListEntry

    lid = client.get("/api/lists").get_json()[0]["id"]
    entry = client.post(f"/api/lists/{lid}/entries", json={"name": "omas eintopf", "category": "Fruit"}).get_json()
    new = {"key": "stew", "en": "Stew", "de": "Eintopf", "category": "Ready meals", "aliases_de": ["Omas Eintopf"]}
    monkeypatch.setattr(catalog, "ITEMS", [*catalog.ITEMS, new])
    with app.extensions["fooddex_db"].session(1) as s:
        assert catalog.sync_catalog(s) == 0
        s.commit()
    t = client.get(f"/api/types/{entry['type_id']}").get_json()
    assert (t["key"], t["name_de"], t["category"]) == ("stew", "Eintopf", "Ready meals")
    with app.extensions["fooddex_db"].session(1) as s:
        assert s.get(ListEntry, entry["id"]).category == "Ready meals"


def test_own_items_named_like_a_starter_item_move_to_its_category_once(app, client):
    from sqlalchemy import delete, select

    from fooddex import catalog
    from fooddex.models import BuiltinChainSeen, ItemType

    db = app.extensions["fooddex_db"]
    with db.session(1) as s:
        s.execute(delete(BuiltinChainSeen).where(BuiltinChainSeen.key == catalog.NAMED))
        for name, category in (("Salad", "Fruit"), ("Ground Beef", "Other"), ("Omas Eintopf", "Fruit")):
            s.add(ItemType(name_de=name, name_en=name, category=category))
        s.commit()

    def own():
        with db.session(1) as s:
            rows = s.scalars(select(ItemType).where(ItemType.key.is_(None)))
            return {t.name_de: (t.category, t.subcategory) for t in rows}

    with db.session(1) as s:
        catalog.sync_catalog(s)
        s.commit()
    assert own() == {
        "Salad": ("Vegetables", "Vegetables/Salad leaves"),
        "Ground Beef": ("Fresh meat", None),
        "Omas Eintopf": ("Fruit", None),
    }
    with db.session(1) as s:
        salad = s.scalar(select(ItemType).where(ItemType.name_de == "Salad"))
        salad.category, salad.subcategory = "Fruit", None
        s.commit()
    with db.session(1) as s:
        catalog.sync_catalog(s)
        s.commit()
    assert own()["Salad"] == ("Fruit", None)  # moved back by hand: it stays


def test_typed_name_on_the_list_is_the_type(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    e = client.post(f"/api/lists/{lid}/entries", json={"name": "milch"}).get_json()
    assert e["type_id"] == type_named(client, "Milk")["id"]
    assert e["category"] == "Dairy"


def test_new_product_gets_its_type_by_name(client):
    p = client.post("/api/products", json={"name": "Thomy Mayonnaise 265 g"}).get_json()
    assert p["type_name_en"] == "Mayonnaise"
    # In a type, the product's own rule is off until set: the type restocks.
    assert p["auto_list"] is False


def test_null_type_keeps_a_product_alone(client):
    p = client.post("/api/products", json={"name": "Milk 1 l", "type_id": None}).get_json()
    assert p["type_id"] is None and p["auto_list"] is True


def test_any_milk_counts_for_the_type(client, fridge):
    milk = type_named(client, "Milk")
    whole = client.post("/api/products", json={"name": "Whole milk 1 l", "type_id": milk["id"]}).get_json()
    uht = client.post("/api/products", json={"name": "UHT milk 1 l", "type_id": milk["id"]}).get_json()
    a, b = stock(client, whole, fridge), stock(client, uht, fridge)
    assert use(client, a)["added_to_list"] is None  # one UHT milk is still at home
    r = use(client, b)
    assert r["added_to_list"]["type_id"] == milk["id"]
    assert r["added_to_list"]["name"] == "Milch"
    assert r["added_to_list"]["product_id"] is None  # any milk
    assert client.get(f"/api/types/{milk['id']}").get_json()["product_count"] == 2


def test_type_minimum_keeps_two_of_any_kind(client, fridge):
    milk = type_named(client, "Milk")
    client.patch(f"/api/types/{milk['id']}", json={"min_stock": 2})
    whole = client.post("/api/products", json={"name": "Whole milk 1 l", "type_id": milk["id"]}).get_json()
    item = stock(client, whole, fridge, 3)
    assert use(client, item)["added_to_list"]["reason"] == "restock"


def test_type_fill_level_counts_every_kind(client, fridge):
    """Spice below 25 %: two open jars of two brands count together (#92)."""
    paprika = client.post("/api/types", json={"name_de": "Testgewürz", "name_en": "Test spice"}).get_json()
    client.patch(f"/api/types/{paprika['id']}", json={"min_fill": 25})
    a = client.post("/api/products", json={"name": "Spice jar A", "type_id": paprika["id"]}).get_json()
    b = client.post("/api/products", json={"name": "Spice jar B", "type_id": paprika["id"]}).get_json()
    ja, jb = stock(client, a, fridge), stock(client, b, fridge)
    client.patch(f"/api/stock/{ja['id']}", json={"fill_percent": 15})
    client.patch(f"/api/stock/{jb['id']}", json={"fill_percent": 20})
    assert open_entries(client) == []  # 35 % together
    client.patch(f"/api/stock/{jb['id']}", json={"fill_percent": 5})
    entries = open_entries(client)
    assert [e["reason"] for e in entries] == ["restock"]
    assert entries[0]["type_id"] == paprika["id"]


def test_usual_product_is_linked(client, fridge):
    milk = type_named(client, "Milk")
    whole = client.post("/api/products", json={"name": "Whole milk 1 l", "type_id": milk["id"]}).get_json()
    client.patch(f"/api/types/{milk['id']}", json={"preferred_product_id": whole["id"]})
    r = use(client, stock(client, whole, fridge))
    assert r["added_to_list"]["product_id"] == whole["id"]
    assert r["added_to_list"]["product_name"] == "Whole milk 1 l"


def test_usual_product_must_be_of_the_type(client):
    milk = type_named(client, "Milk")
    mayo = client.post("/api/products", json={"name": "Thomy Mayonnaise"}).get_json()
    res = client.patch(f"/api/types/{milk['id']}", json={"preferred_product_id": mayo["id"]})
    assert res.status_code == 422


def test_product_rule_links_the_exact_product(client, fridge):
    """Keep this Thomy mayo in stock, while another mayo is still there."""
    mayo_type = type_named(client, "Mayonnaise")
    thomy = client.post("/api/products", json={"name": "Thomy Mayonnaise"}).get_json()
    other = client.post("/api/products", json={"name": "Mayonnaise light"}).get_json()
    client.patch(f"/api/products/{thomy['id']}", json={"auto_list": True})
    stock(client, other, fridge)
    r = use(client, stock(client, thomy, fridge))
    assert r["added_to_list"]["type_id"] == mayo_type["id"]
    assert r["added_to_list"]["product_id"] == thomy["id"]


def test_one_entry_per_type_and_a_second_rule_adds_the_link(client, fridge):
    mayo_type = type_named(client, "Mayonnaise")
    thomy = client.post("/api/products", json={"name": "Thomy Mayonnaise"}).get_json()
    client.patch(f"/api/products/{thomy['id']}", json={"auto_list": True})
    lid = client.get("/api/lists").get_json()[0]["id"]
    client.post(f"/api/lists/{lid}/entries", json={"name": "Mayonnaise"})
    use(client, stock(client, thomy, fridge))
    entries = [e for e in open_entries(client) if e["type_id"] == mayo_type["id"]]
    assert len(entries) == 1 and entries[0]["product_id"] == thomy["id"]


def test_untyped_product_restocks_as_before(client, fridge):
    p = client.post("/api/products", json={"name": "Grandma's chutney", "type_id": None}).get_json()
    r = use(client, stock(client, p, fridge))
    assert r["added_to_list"]["name"] == "Grandma's chutney" and r["added_to_list"]["type_id"] is None


def test_bringing_any_milk_home_ticks_off_milk(client, fridge):
    milk = type_named(client, "Milk")
    lid = client.get("/api/lists").get_json()[0]["id"]
    any_milk = client.post(f"/api/lists/{lid}/entries", json={"name": "Milk"}).get_json()
    whole = client.post("/api/products", json={"name": "Whole milk 1 l", "type_id": milk["id"]}).get_json()
    stock(client, whole, fridge)
    assert any_milk["id"] not in [e["id"] for e in open_entries(client)]


def test_bringing_another_mayo_leaves_the_wanted_one_on_the_list(client, fridge):
    thomy = client.post("/api/products", json={"name": "Thomy Mayonnaise"}).get_json()
    other = client.post("/api/products", json={"name": "Mayonnaise light"}).get_json()
    lid = client.get("/api/lists").get_json()[0]["id"]
    e = client.post(f"/api/lists/{lid}/entries", json={"name": "Mayonnaise", "product_id": thomy["id"]}).get_json()
    stock(client, other, fridge)
    assert e["id"] in [x["id"] for x in open_entries(client)]
    stock(client, thomy, fridge)
    assert e["id"] not in [x["id"] for x in open_entries(client)]


def test_entry_product_can_be_changed_or_cleared(client):
    milk = type_named(client, "Milk")
    whole = client.post("/api/products", json={"name": "Whole milk 1 l", "type_id": milk["id"]}).get_json()
    lid = client.get("/api/lists").get_json()[0]["id"]
    e = client.post(f"/api/lists/{lid}/entries", json={"name": "Milk"}).get_json()
    e = client.patch(f"/api/entries/{e['id']}", json={"product_id": whole["id"]}).get_json()
    assert e["product_name"] == "Whole milk 1 l"
    e = client.patch(f"/api/entries/{e['id']}", json={"product_id": None}).get_json()
    assert e["product_id"] is None and e["type_id"] == milk["id"]


def test_typed_entry_takes_the_usual_product(client):
    mayo = type_named(client, "Mayonnaise")
    thomy = client.post(
        "/api/products", json={"name": "Thomy Mayonnaise", "brand": "Thomy", "type_id": mayo["id"]}
    ).get_json()
    client.patch(f"/api/types/{mayo['id']}", json={"preferred_product_id": thomy["id"]})
    lid = client.get("/api/lists").get_json()[0]["id"]
    e = client.post(f"/api/lists/{lid}/entries", json={"name": mayo["name_en"]}).get_json()
    assert e["type_id"] == mayo["id"] and e["product_id"] == thomy["id"]
    # "Any brand" still clears it.
    e = client.patch(f"/api/entries/{e['id']}", json={"product_id": None}).get_json()
    assert e["product_id"] is None


def test_own_type_and_hiding_a_starter_type(client):
    t = client.post("/api/types", json={"name_de": "Hauslimo", "category": "Drinks", "icon": "bottle"}).get_json()
    assert t["name_en"] == "Hauslimo" and t["key"] is None
    assert client.post("/api/types", json={"name_de": "hauslimo"}).status_code == 409
    assert client.delete(f"/api/types/{t['id']}").status_code == 204
    assert client.get(f"/api/types/{t['id']}").status_code == 404

    milk = type_named(client, "Milk")
    client.delete(f"/api/types/{milk['id']}")
    assert milk["id"] not in [x["id"] for x in client.get("/api/types").get_json()]
    assert client.get(f"/api/types/{milk['id']}").get_json()["hidden"] is True


def test_suggestions_and_assigning_in_one_go(client):
    p = client.post("/api/products", json={"name": "Thomy Senf mild", "type_id": None}).get_json()
    sug = client.get("/api/types/suggestions").get_json()
    hit = next(x for x in sug if x["product"]["id"] == p["id"])
    assert hit["type"]["key"] == "mustard"
    done = client.post(
        "/api/types/assign", json={"assignments": [{"product_id": p["id"], "type_id": hit["type"]["id"]}]}
    ).get_json()
    assert done[0]["type_name_en"] == "Mustard"
    assert [x["id"] for x in client.get(f"/api/products?type_id={hit['type']['id']}").get_json()] == [p["id"]]


def test_other_names_the_household_gives_an_item(app, client):
    from fooddex import catalog

    butter = type_named(client, "Butter")
    res = client.patch(f"/api/types/{butter['id']}", json={"own_aliases": [" Bröötlischmieri ", "bröötlischmieri"]})
    assert res.status_code == 200 and res.get_json()["own_aliases"] == ["Bröötlischmieri"]
    assert [t["id"] for t in client.get("/api/types?q=bröötlisch").get_json()] == [butter["id"]]
    lid = client.get("/api/lists").get_json()[0]["id"]
    entry = client.post(f"/api/lists/{lid}/entries", json={"name": "Bröötlischmieri"}).get_json()
    assert entry["type_id"] == butter["id"]
    # A catalog update brings its own names and leaves these.
    with app.extensions["fooddex_db"].session(1) as s:
        catalog.sync_catalog(s)
        s.commit()
    after = client.get(f"/api/types/{butter['id']}").get_json()
    assert after["own_aliases"] == ["Bröötlischmieri"] and "Anke" in after["aliases"]


def test_household_tags_on_items(client):
    vinegar = type_named(client, "Vinegar")
    res = client.patch(f"/api/types/{vinegar['id']}", json={"tags": [" Cleaning ", "cleaning", "Salad  dressing"]})
    assert res.status_code == 200 and res.get_json()["tags"] == ["Cleaning", "Salad dressing"]
    # Tagging a starter item is the household's own grouping, not a change to the item itself.
    assert client.get(f"/api/types/{vinegar['id']}").get_json()["tags"] == ["Cleaning", "Salad dressing"]
    cleaning = [t["name_en"] for t in client.get("/api/types?tag=CLEANING").get_json()]
    assert "Vinegar" in cleaning and "Cleaning vinegar" in cleaning  # the household's tag and the starter one
    assert "Vinegar" in [t["name_en"] for t in client.get("/api/types?q=clean").get_json()]
    own = client.post("/api/types", json={"name_de": "Räucherchips", "tags": ["BBQ"]}).get_json()
    assert own["tags"] == ["BBQ"]
    assert client.patch(f"/api/types/{own['id']}", json={"tags": ["x" * 31]}).status_code == 422
    assert client.patch(f"/api/types/{own['id']}", json={"tags": []}).get_json()["tags"] == []


def test_product_search_matches_brand(client):
    client.post("/api/products", json={"name": "Mayonnaise 265 g", "brand": "Thomy"})
    assert [p["name"] for p in client.get("/api/products?q=thomy").get_json()] == ["Mayonnaise 265 g"]


def test_product_search_matches_item_name(client):
    milk = type_named(client, "Milk")
    client.post("/api/products", json={"name": "Lait entier UHT", "type_id": milk["id"]})
    client.post("/api/products", json={"name": "Thomy Senf mild", "type_id": None})
    assert [p["name"] for p in client.get("/api/products?q=milk").get_json()] == ["Lait entier UHT"]
    assert [p["name"] for p in client.get("/api/products?q=Milch").get_json()] == ["Lait entier UHT"]


# Open Food Facts


def fake_off(product: dict) -> httpx.Client:
    return httpx.Client(
        transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"status": 1, "product": product}))
    )


UHT = {
    "product_name": "Vollmilch UHT",
    "brands": "Emmi, Something",
    "quantity": "1 l",
    "product_quantity": "1000",
    "product_quantity_unit": "ml",
    "categories_tags": MILK_TAGS,
    "labels_tags": ["en:swiss-made"],
    "allergens_tags": ["en:milk"],
    "traces_tags": [],
    "nutriments": {"energy-kcal_100g": 64, "fat_100g": 3.5, "proteins_100g": 3.3, "salt_100g": "x"},
    "nutriscore_grade": "B",
    "nova_group": 1,
    "conservation_conditions_de": "Nach dem Öffnen gekühlt aufbewahren.",
    "ingredients_text_de": "Vollmilch",
    "origins": "Schweiz",
}


def test_lookup_keeps_the_details():
    info = off.lookup("https://off.test", "7610000000001", client=fake_off(UHT))
    assert info["name"] == "Vollmilch UHT 1 l" and info["brand"] == "Emmi"
    assert (info["package_amount"], info["package_unit"]) == (1000.0, "ml")
    assert info["off_categories"] == MILK_TAGS and info["category"] == "Dairy"
    assert info["labels"] == ["en:swiss-made"] and info["allergens"] == ["en:milk"]
    assert info["nutrition"] == {"energy_kcal": 64.0, "fat": 3.5, "proteins": 3.3}
    assert info["nutriscore"] == "b" and info["nova"] == 1
    assert info["storage"].startswith("Nach dem Öffnen")
    assert info["off_data"] == {"brands": "Emmi, Something", "ingredients_text_de": "Vollmilch", "origins": "Schweiz"}


@pytest.mark.parametrize(
    ("product", "size"),
    [
        ({"quantity": "500 g"}, (500.0, "g")),
        ({"quantity": "1,5 l"}, (1.5, "l")),
        ({"product_quantity": 265, "product_quantity_unit": "g"}, (265.0, "g")),
        ({"quantity": "6 x 1,5 l", "product_quantity": 9000, "product_quantity_unit": "ml"}, (1.5, "l")),
        ({"quantity": "4 × 125 g"}, (125.0, "g")),
        ({"product_quantity": 1000}, (None, None)),
    ],
)
def test_package_size(product, size):
    assert off.package_size(product) == size


@pytest.mark.parametrize(
    ("quantity", "count"),
    [("6 x 1,5 l", 6), ("4 × 125 g", 4), ("1 x 500 g", None), ("500 g", None), (None, None)],
)
def test_pack_count(quantity, count):
    assert off.pack_count({"quantity": quantity}) == count


@pytest.fixture()
def off_client(monkeypatch):
    from fooddex import create_app

    app = create_app(Settings(database_url=TEST_DB, off_enabled=True, off_builtin=False), create_tables=True)
    products = {"7610000000001": UHT}
    real = off.lookup

    def lookup(_base, code, client=None):
        p = products.get(code)
        return real("https://off.test", code, client=fake_off(p)) if p else None

    monkeypatch.setattr(off, "lookup", lookup)
    c = app.test_client()
    c.environ_base["HTTP_X_FOODDEX"] = "1"
    from tests.conftest import OWNER

    assert c.post("/api/auth/setup", json=OWNER).status_code == 201
    return c, products


def test_scan_suggests_the_type_from_categories(off_client):
    client, _ = off_client
    p = client.get("/api/products/barcode/7610000000001").get_json()
    assert p["found"] == "open_food_facts"
    assert p["type_name_en"] == "Milk" and p["package_unit"] == "ml" and p["nutriscore"] == "b"


def test_agar_agar_is_not_fish(off_client):
    """Open Food Facts files seaweed under seafood; agar agar (#90) and nori must not land in Fish."""
    client, products = off_client
    seafood = ["en:plant-based-foods-and-beverages", "en:plant-based-foods", "en:seafood"]
    products["76242090"] = {"product_name": "Agar Agar", "categories_tags": [*seafood, "en:seaweeds", "en:agar-agar"]}
    products["7610000000009"] = {"product_name": "Nori", "categories_tags": [*seafood, "en:seaweeds"]}
    nori = client.get("/api/products/barcode/7610000000009").get_json()
    assert nori["type_name_en"] == "Seaweed"
    agar = client.get("/api/products/barcode/76242090").get_json()
    assert agar["type_name_en"] == "Agar agar" and agar["category"] == "Baking"


def test_scan_learns_from_what_the_household_did(off_client):
    """Someone moved an oat drink into Milk: the next oat drink goes there too."""
    client, products = off_client
    oat = {
        "product_name": "Hafer Drink",
        "categories_tags": ["en:plant-based-milk-alternatives", "en:oat-based-drinks"],
    }
    products["7610000000002"] = oat
    products["7610000000003"] = oat | {"product_name": "Bio Haferdrink"}
    first = client.get("/api/products/barcode/7610000000002").get_json()
    assert first["type_name_en"] != "Milk"
    milk = type_named(client, "Milk")
    client.patch(f"/api/products/{first['id']}", json={"type_id": milk["id"]})
    second = client.get("/api/products/barcode/7610000000003").get_json()
    assert second["type_name_en"] == "Milk"


def test_editing_the_details(client, milk):
    p = client.patch(
        f"/api/products/{milk['id']}",
        json={"package_amount": 1, "package_unit": "l", "labels": ["en:organic"], "nutrition": {"fat": 3.5}},
    ).get_json()
    assert p["labels"] == ["en:organic"] and p["nutrition"] == {"fat": 3.5} and p["package_amount"] == 1
    assert client.patch(f"/api/products/{milk['id']}", json={"nutrition": {"vitamins": 1}}).status_code == 422


# Form, labels and the household's own items


def test_unknown_typed_name_becomes_an_own_item(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    e = client.post(f"/api/lists/{lid}/entries", json={"name": "Rivella  rot", "category": "Drinks"}).get_json()
    t = client.get(f"/api/types/{e['type_id']}").get_json()
    assert t["name_de"] == "Rivella rot" and t["key"] is None and t["category"] == "Drinks" and t["icon"] is None
    again = client.post(f"/api/lists/{lid}/entries", json={"name": "rivella rot"}).get_json()
    assert again["type_id"] == t["id"]
    t = client.patch(f"/api/types/{t['id']}", json={"icon": "bottle", "name_en": "Rivella red", "form": "chilled"})
    assert t.get_json()["icon"] == "bottle" and t.get_json()["form"] == "chilled"


def test_frozen_items_sort_into_frozen(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    peas = client.post(f"/api/lists/{lid}/entries", json={"name": "frozen peas"}).get_json()
    assert peas["form"] == "frozen"
    spinach = client.post(f"/api/lists/{lid}/entries", json={"name": "Spinat", "form": "frozen"}).get_json()
    groups = client.get(f"/api/lists/{lid}").get_json()["groups"]
    frozen = next(g for g in groups if g["title"] == "Frozen")
    assert {peas["id"], spinach["id"]} <= {e["id"] for e in frozen["entries"]}


def test_scanned_frozen_product_keeps_its_form_and_labels(client, fridge):
    p = client.post(
        "/api/products",
        json={"name": "Bio Spinat", "form": "frozen", "labels": ["en:organic", "en:eu-organic"], "type_id": None},
    ).get_json()
    client.patch(f"/api/products/{p['id']}", json={"type_id": type_named(client, "Spinach")["id"], "auto_list": True})
    r = use(client, stock(client, p, fridge))
    assert r["added_to_list"]["form"] == "frozen"
    assert r["added_to_list"]["labels"] == ["en:organic"]  # only the labels the apps show


def test_form_from_categories():
    assert off.form_from_tags(["en:plant-based-foods", "en:frozen-foods", "en:frozen-vegetables"]) == "frozen"
    assert off.form_from_tags(["en:canned-foods"]) == "tinned"
    assert off.form_from_tags(["en:dairies"]) is None


def test_entry_labels_can_be_changed(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    e = client.post(f"/api/lists/{lid}/entries", json={"name": "Milk", "labels": ["en:organic"]}).get_json()
    e = client.patch(f"/api/entries/{e['id']}", json={"labels": ["en:no-lactose"]}).get_json()
    assert e["labels"] == ["en:no-lactose"]


# Catalog care: updates for untouched starter items, exporting the household's own


def test_catalog_update_reaches_only_untouched_starter_items(app, client, monkeypatch):
    from fooddex import catalog

    milk = type_named(client, "Milk")
    butter = type_named(client, "Butter")
    client.patch(f"/api/types/{butter['id']}", json={"icon": "cheese"})  # the household's choice
    client.patch(f"/api/types/{milk['id']}", json={"min_stock": 2})  # a rule is no catalog field
    items = [dict(i, icon="bottle") if i["key"] in ("milk", "butter") else i for i in catalog.ITEMS]
    monkeypatch.setattr(catalog, "ITEMS", items)
    with app.extensions["fooddex_db"].session(1) as s:
        catalog.sync_catalog(s)
    assert client.get(f"/api/types/{milk['id']}").get_json()["icon"] == "bottle"
    assert client.get(f"/api/types/{milk['id']}").get_json()["min_stock"] == 2
    assert client.get(f"/api/types/{butter['id']}").get_json()["icon"] == "cheese"


def test_export_own_items_most_listed_first(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    for name in ("Rivella rot", "Omas Eintopf", "Rivella rot"):
        e = client.post(f"/api/lists/{lid}/entries", json={"name": name, "category": "Drinks"}).get_json()
        client.patch(f"/api/entries/{e['id']}", json={"done": True})
    client.post(f"/api/lists/{lid}/entries", json={"name": "Milk"})  # a starter item: not exported
    items = client.get("/api/types/custom/export").get_json()["items"]
    assert [(i["key"], i["times_listed"]) for i in items] == [("rivella_rot", 2), ("omas_eintopf", 1)]
    assert set(items[0]) >= {"key", "en", "de", "category", "icon", "colour", "form", "off_tags"}


def test_export_is_for_the_owner(client):
    invite = client.post("/api/auth/invites").get_json()
    member = client.application.test_client()
    member.environ_base["HTTP_X_FOODDEX"] = "1"
    res = member.post(
        "/api/auth/accept",
        json={
            "token": invite["token"],
            "username": "member",
            "display_name": "Member",
            "password": "another long password",
        },
    )
    assert res.status_code == 201
    assert member.get("/api/types/custom/export").status_code == 403
