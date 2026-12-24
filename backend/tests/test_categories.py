"""Categories: editable rows (names, icon, colour, order, hidden) behind the category names items store."""

from uuid import uuid4


def cats(client, hidden=False):
    return client.get("/api/categories/all" + ("?hidden=1" if hidden else "")).get_json()


def cat(client, key, hidden=True):
    return next(c for c in cats(client, hidden) if c["key"] == key)


def uid():
    return str(uuid4())


def push(client, *actions):
    res = client.post("/api/sync/push", json={"actions": list(actions)})
    assert res.status_code == 200, res.get_json()
    return res.get_json()["results"]


def act(type_, row_uid, **data):
    return {"id": uid(), "type": type_, "uid": row_uid, "data": data}


def test_starter_categories_come_in_shop_order(client):
    rows = cats(client)
    assert rows[0]["key"] == "Fruit" and rows[0]["name_de"] == "Früchte"
    assert rows[-1]["key"] == "Other"
    dairy = cat(client, "Dairy")
    assert dairy["starter"] and dairy["icon"] == "milk" and dairy["colour"] is None  # the app has the colour
    assert dairy["item_count"] > 5
    assert client.get("/api/categories").get_json() == [c["key"] for c in rows]


def test_a_starter_category_from_an_update_goes_before_other(app, client):
    from sqlalchemy import delete

    from fooddex.categories import sync_categories
    from fooddex.models import Category, ItemType

    client.post("/api/categories", json={"name_de": "Party"})
    with app.extensions["fooddex_db"].session(1) as s:
        s.execute(delete(ItemType).where(ItemType.category == "Tech"))
        s.execute(delete(Category).where(Category.key == "Tech"))
        s.commit()
        assert sync_categories(s) == 1
        s.commit()
    keys = [c["key"] for c in cats(client)]
    assert keys[-3:] == ["Tech", "Other", "Party"]


def test_every_category_in_use_has_a_row(app):
    from fooddex.categories import sync_categories

    with app.extensions["fooddex_db"].session(1) as s:
        assert sync_categories(s) == 0


def test_rename_keeps_the_key(client, milk):
    dairy = cat(client, "Dairy")
    res = client.patch(f"/api/categories/{dairy['id']}", json={"name_de": "Milch und Käse", "colour": "aqua"})
    assert res.status_code == 200
    assert res.get_json()["key"] == "Dairy" and res.get_json()["product_count"] == 1
    assert client.get(f"/api/products/{milk['id']}").get_json()["category"] == "Dairy"


def test_one_category_per_item(client):
    milk = next(t for t in client.get("/api/types?q=milk").get_json() if t["key"] == "milk")
    a = client.post("/api/products", json={"name": "Whole milk", "type_id": milk["id"]}).get_json()
    b = client.post("/api/products", json={"name": "UHT milk", "type_id": milk["id"]}).get_json()
    assert a["category"] == b["category"] == "Dairy"
    lid = client.get("/api/lists").get_json()[0]["id"]
    e = client.post(f"/api/lists/{lid}/entries", json={"name": "Milk"}).get_json()
    # Moving one product moves the item, its other products and its open entries.
    client.patch(f"/api/products/{a['id']}", json={"category": "Drinks"})
    assert client.get(f"/api/types/{milk['id']}").get_json()["category"] == "Drinks"
    assert client.get(f"/api/products/{b['id']}").get_json()["category"] == "Drinks"
    groups = client.get(f"/api/lists/{lid}").get_json()["groups"]
    assert next(g["title"] for g in groups if any(x["id"] == e["id"] for x in g["entries"])) == "Drinks"
    # Moving the item moves its products.
    client.patch(f"/api/types/{milk['id']}", json={"category": "Dairy"})
    assert client.get(f"/api/products/{a['id']}").get_json()["category"] == "Dairy"
    # A product put into another item takes that item's category; one without an item keeps its own.
    mayo = next(t for t in client.get("/api/types?q=mayonnaise").get_json() if t["key"] == "mayonnaise")
    moved = client.patch(f"/api/products/{b['id']}", json={"type_id": mayo["id"]}).get_json()
    assert moved["category"] == mayo["category"]
    loose = client.post("/api/products", json={"name": "Thing", "category": "Sweets", "type_id": None}).get_json()
    assert loose["category"] == "Sweets"


def test_places_show_the_category_set_on_the_item(client, fridge, milk):
    """#103: a category changed on the item page shows in every place the item is in."""
    client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"], "quantity": 1})
    assert milk["type_id"]  # Milk 1 l sits in the Milk item, whose category wins unless set on the product
    assert client.patch(f"/api/products/{milk['id']}", json={"category": "Frozen"}).status_code == 200
    stock = client.get(f"/api/places/{fridge['id']}").get_json()["stock"]
    assert [i["category"] for i in stock] == ["Frozen"]
    assert client.get(f"/api/types/{milk['type_id']}").get_json()["category"] == "Frozen"


def test_rename_clash_is_refused(client):
    dairy = cat(client, "Dairy")
    res = client.patch(f"/api/categories/{dairy['id']}", json={"name_en": "Drinks"})
    assert res.status_code == 409


def test_a_customised_starter_keeps_its_edits_on_update(app, client):
    from fooddex.categories import sync_categories
    from fooddex.models import Category

    dairy = cat(client, "Dairy")
    client.patch(f"/api/categories/{dairy['id']}", json={"icon": "cheese"})
    frozen = cat(client, "Frozen")
    with app.extensions["fooddex_db"].session(1) as s:
        s.get(Category, dairy["id"]).name_de = "Alt"
        s.get(Category, frozen["id"]).name_de = "Alt"
    with app.extensions["fooddex_db"].session(1) as s:
        sync_categories(s)
    assert cat(client, "Dairy")["name_de"] == "Alt"  # customised: left alone
    assert cat(client, "Frozen")["name_de"] == "Tiefkühl"  # untouched: refreshed


def test_typed_names_resolve_to_the_key(client):
    p = client.post("/api/products", json={"name": "Gouda", "category": "milchprodukte"}).get_json()
    assert p["category"] == "Dairy"
    dairy = cat(client, "Dairy")
    client.patch(f"/api/categories/{dairy['id']}", json={"name_en": "Dairy and eggs"})
    p = client.post("/api/products", json={"name": "Brie", "category": "Dairy and eggs"}).get_json()
    assert p["category"] == "Dairy"


def test_a_new_name_becomes_a_household_category(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    client.post(f"/api/lists/{lid}/entries", json={"name": "Balloons", "category": "Party"})
    party = cat(client, "Party")
    assert not party["starter"] and party["position"] > cat(client, "Other")["position"]
    assert "Party" in client.get("/api/categories").get_json()


def test_create_category(client):
    res = client.post("/api/categories", json={"name_de": "Grillen", "name_en": "Barbecue", "icon": "fire"})
    assert res.status_code == 201
    assert res.get_json()["key"] == "Barbecue" and res.get_json()["name_de"] == "Grillen"
    assert client.post("/api/categories", json={"name_de": "grillen"}).status_code == 409
    assert client.post("/api/categories", json={"name_de": "Getränke"}).status_code == 409


def test_sub_categories_sit_under_their_category(client):
    sauces = cat(client, "Sauces")
    pasta = next(c for c in sauces["subs"] if c["key"] == "Sauces/Pasta sauces")
    assert pasta["name_de"] == "Pastasaucen" and pasta["parent"] == "Sauces" and pasta["item_count"] > 3
    assert "Sauces/Pasta sauces" not in client.get("/api/categories").get_json()
    # The same name may be used under two categories, not twice under one.
    new = {"name_de": "Vegan", "parent": "Sauces"}
    own = client.post("/api/categories", json=new)
    assert own.status_code == 201 and own.get_json()["key"] == "Sauces/Vegan"
    assert client.post("/api/categories", json=new).status_code == 409
    assert client.post("/api/categories", json=new | {"parent": "Cheese"}).status_code == 201
    assert client.post("/api/categories", json=new | {"parent": "Sauces/Vegan"}).status_code == 422
    assert client.post("/api/categories", json=new | {"parent": "Nope"}).status_code == 422
    subs = [c["id"] for c in cat(client, "Sauces")["subs"]]
    assert client.post("/api/categories/order", json={"ids": subs[::-1]}).status_code == 200
    assert [c["id"] for c in cat(client, "Sauces")["subs"]] == subs[::-1]
    # Deleting an own one leaves its items in the category.
    t = client.post("/api/types", json={"name_de": "Dip X", "category": "Sauces", "subcategory": "Sauces/Vegan"})
    assert t.get_json()["subcategory"] == "Sauces/Vegan"
    assert client.delete(f"/api/categories/{own.get_json()['id']}").status_code == 204
    t = client.get(f"/api/types/{t.get_json()['id']}").get_json()
    assert t["category"] == "Sauces" and t["subcategory"] is None


def test_an_item_has_one_sub_category_of_its_category(client):
    t = next(t for t in client.get("/api/types?q=pasta sauce").get_json() if t["key"] == "pasta_sauce")
    url = f"/api/types/{t['id']}"
    assert (t["category"], t["subcategory"]) == ("Sauces", "Sauces/Pasta sauces")
    # Another category: the old sub-category goes; a sub-category alone brings its category with it.
    t = client.patch(url, json={"category": "Tins"}).get_json()
    assert (t["category"], t["subcategory"]) == ("Tins", None)
    t = client.patch(url, json={"subcategory": "Pasta/Fresh pasta"}).get_json()
    assert (t["category"], t["subcategory"]) == ("Pasta", "Pasta/Fresh pasta")
    t = client.patch(url, json={"subcategory": "Sauces/Dressings", "category": "Pasta"}).get_json()
    assert (t["category"], t["subcategory"]) == ("Pasta", None)
    # A product keeps to categories: a sub-category's key means its category.
    p = client.post("/api/products", json={"name": "Thing", "category": "Sauces/Dressings", "type_id": None})
    assert p.get_json()["category"] == "Sauces"


def test_reorder(client):
    snacks, drinks = cat(client, "Sweets"), cat(client, "Drinks")
    res = client.post("/api/categories/order", json={"ids": [snacks["id"], drinks["id"]]})
    assert res.status_code == 200
    assert [c["key"] for c in cats(client)][:3] == ["Sweets", "Drinks", "Fruit"]
    assert client.post("/api/categories/order", json={"ids": [99999]}).status_code == 404


def test_hiding_a_starter_keeps_its_items(client):
    pets = cat(client, "Pets")
    assert client.delete(f"/api/categories/{pets['id']}").status_code == 204
    assert "Pets" not in client.get("/api/categories").get_json()
    hidden = cat(client, "Pets", hidden=True)
    assert hidden["hidden"] and hidden["item_count"] > 0
    client.patch(f"/api/categories/{pets['id']}", json={"hidden": False})
    assert "Pets" in client.get("/api/categories").get_json()


def test_other_cannot_go(client):
    other = cat(client, "Other")
    assert client.delete(f"/api/categories/{other['id']}").status_code == 422
    assert client.patch(f"/api/categories/{other['id']}", json={"hidden": True}).status_code == 422


def test_deleting_an_own_category_moves_its_items(client):
    own = client.post("/api/categories", json={"name_de": "Party"}).get_json()
    p = client.post("/api/products", json={"name": "Balloons", "category": "Party"}).get_json()
    t = client.post("/api/types", json={"name_de": "Partyhut", "category": "Party"}).get_json()
    chain = client.post("/api/chains", json={"name": "Shop"}).get_json()
    aisle = client.post("/api/aisles", json={"chain_id": chain["id"], "name": "1", "categories": ["Party", "Sweets"]})
    assert aisle.status_code == 201, aisle.get_json()
    snacks = cat(client, "Sweets")
    assert client.delete(f"/api/categories/{own['id']}?into={snacks['id']}").status_code == 204
    assert client.get(f"/api/products/{p['id']}").get_json()["category"] == "Sweets"
    assert client.get(f"/api/types/{t['id']}").get_json()["category"] == "Sweets"
    aisles = client.get(f"/api/chains/{chain['id']}/aisles").get_json()
    assert aisles["aisles"][0]["categories"] == ["Sweets"]
    assert "Party" not in [c["key"] for c in cats(client, hidden=True)]


def test_categories_sync(client):
    rows = client.get("/api/sync/pull").get_json()["changes"]["categories"]
    assert {"Dairy", "Other"} <= {r["key"] for r in rows}
    a, b = uid(), uid()
    res = push(client, act("category.create", a, name_de="Party"), act("category.create", b, name_de="party"))
    assert res[0]["status"] == "applied" and res[1]["status"] == "merged"
    assert push(client, act("category.update", a, colour="rose", position=0))[0]["status"] == "applied"
    assert cat(client, "Party")["colour"] == "rose"
    assert push(client, act("category.delete", a))[0]["status"] == "applied"
    assert "Party" not in [c["key"] for c in cats(client, hidden=True)]
    assert push(client, act("category.delete", a))[0]["status"] == "applied"  # again: no-op


def test_the_list_follows_the_category_order(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    client.post(f"/api/lists/{lid}/entries", json={"name": "Milk"})
    client.post(f"/api/lists/{lid}/entries", json={"name": "Crisps", "category": "Sweets"})
    titles = [g["title"] for g in client.get(f"/api/lists/{lid}").get_json()["groups"]]
    assert titles.index("Dairy") < titles.index("Sweets")
    client.post("/api/categories/order", json={"ids": [cat(client, "Sweets")["id"]]})
    titles = [g["title"] for g in client.get(f"/api/lists/{lid}").get_json()["groups"]]
    assert titles.index("Sweets") < titles.index("Dairy")
