import pytest


@pytest.fixture()
def groceries(client):
    return client.get("/api/lists").get_json()[0]["id"]


@pytest.fixture()
def migros(client):
    c = client.post("/api/chains", json={"name": "Migros"}).get_json()
    for name, cats in [("Fruit and veg", ["Fruit and veg"]), ("Bakery", ["Bakery"]), ("Dairy", ["Dairy"])]:
        assert (
            client.post("/api/aisles", json={"chain_id": c["id"], "name": name, "categories": cats}).status_code == 201
        )
    return c


def add(client, lid, name, cat):
    client.post(f"/api/lists/{lid}/entries", json={"name": name, "category": cat})


def titles(client, lid, store_id):
    return [g["title"] for g in client.get(f"/api/lists/{lid}?store_id={store_id}").get_json()["groups"]]


def entries_of(client, lid, store_id):
    return {
        g["title"]: [e["name"] for e in g["entries"]]
        for g in client.get(f"/api/lists/{lid}?store_id={store_id}").get_json()["groups"]
    }


def test_branch_follows_chain_aisles(client, groceries, migros):
    st = client.post("/api/stores", json={"name": "Altstadt", "chain_id": migros["id"]}).get_json()
    for name, cat in [("Milk", "Dairy"), ("Bread", "Bakery"), ("Apples", "Fruit and veg"), ("Tape", "Household")]:
        add(client, groceries, name, cat)
    assert titles(client, groceries, st["id"]) == ["Fruit and veg", "Bakery", "Dairy", "Household"]
    assert client.get(f"/api/stores/{st['id']}").get_json()["aisles_from"] == "chain"


def test_item_placed_apart_from_its_category(client, groceries, migros):
    st = client.post("/api/stores", json={"name": "Altstadt", "chain_id": migros["id"]}).get_json()
    add(client, groceries, "Milk", "Dairy")
    add(client, groceries, "Eggs", "Dairy")
    # At this chain, eggs are next to the bread.
    r = client.put("/api/placements", json={"chain_id": migros["id"], "item": "Eggs", "aisle_name": "Bakery"})
    assert r.status_code == 200
    assert entries_of(client, groceries, st["id"]) == {"Bakery": ["Eggs"], "Dairy": ["Milk"]}


def test_branch_placement_beats_chain(client, groceries, migros):
    a = client.post("/api/stores", json={"name": "Altstadt", "chain_id": migros["id"]}).get_json()
    b = client.post("/api/stores", json={"name": "Bahnhof", "chain_id": migros["id"]}).get_json()
    add(client, groceries, "Eggs", "Dairy")
    client.put("/api/placements", json={"chain_id": migros["id"], "item": "eggs", "aisle_name": "Bakery"})
    client.put("/api/placements", json={"store_id": b["id"], "item": "Eggs ", "aisle_name": "Fruit and veg"})
    assert entries_of(client, groceries, a["id"]) == {"Bakery": ["Eggs"]}
    assert entries_of(client, groceries, b["id"]) == {"Fruit and veg": ["Eggs"]}


def test_customised_branch_has_own_order(client, groceries, migros):
    a = client.post("/api/stores", json={"name": "Altstadt", "chain_id": migros["id"]}).get_json()
    b = client.post("/api/stores", json={"name": "Bahnhof", "chain_id": migros["id"]}).get_json()
    for name, cat in [("Milk", "Dairy"), ("Bread", "Bakery"), ("Apples", "Fruit and veg")]:
        add(client, groceries, name, cat)
    # A branch can't change chain aisles in place.
    assert client.post("/api/aisles", json={"store_id": b["id"], "name": "Flowers"}).status_code == 409
    aisles = client.post(f"/api/stores/{b['id']}/customise").get_json()["aisles"]
    assert [x["store_id"] for x in aisles] == [b["id"]] * 3
    client.put("/api/aisles/order", json={"aisle_ids": [aisles[2]["id"], aisles[0]["id"], aisles[1]["id"]]})
    assert titles(client, groceries, b["id"]) == ["Dairy", "Fruit and veg", "Bakery"]
    assert titles(client, groceries, a["id"]) == ["Fruit and veg", "Bakery", "Dairy"]
    # Back to the chain's aisles.
    client.post(f"/api/stores/{b['id']}/inherit")
    assert titles(client, groceries, b["id"]) == ["Fruit and veg", "Bakery", "Dairy"]


def test_category_moves_between_aisles(client, migros):
    aisles = client.get(f"/api/chains/{migros['id']}/aisles").get_json()["aisles"]
    client.patch(f"/api/aisles/{aisles[0]['id']}", json={"categories": ["Fruit and veg", "Bakery"]})
    after = {a["name"]: a["categories"] for a in client.get(f"/api/chains/{migros['id']}/aisles").get_json()["aisles"]}
    assert after == {"Fruit and veg": ["Fruit and veg", "Bakery"], "Bakery": [], "Dairy": ["Dairy"]}


def test_section_with_a_tag_takes_its_items(client, groceries, migros):
    st = client.post("/api/stores", json={"name": "Altstadt", "chain_id": migros["id"]}).get_json()
    sausage = client.post(f"/api/lists/{groceries}/entries", json={"name": "Cervelat", "category": "Dairy"}).get_json()
    client.post(f"/api/lists/{groceries}/entries", json={"name": "Charcoal", "category": "Household"})
    client.post(f"/api/lists/{groceries}/entries", json={"name": "Yoghurt", "category": "Dairy"})
    for name in ("Cervelat", "Charcoal"):
        tid = next(
            e["type_id"]
            for g in client.get(f"/api/lists/{groceries}").get_json()["groups"]
            for e in g["entries"]
            if e["name"] == name
        )
        assert client.patch(f"/api/types/{tid}", json={"tags": ["BBQ"]}).status_code == 200
    grill = client.post("/api/aisles", json={"chain_id": migros["id"], "name": "Grill", "tags": ["bbq", "BBQ "]})
    assert grill.status_code == 201 and grill.get_json()["tags"] == ["bbq"]
    assert entries_of(client, groceries, st["id"]) == {"Dairy": ["Yoghurt"], "Grill": ["Cervelat", "Charcoal"]}
    # The item's own placement still wins over the tag.
    client.put("/api/placements", json={"chain_id": migros["id"], "item": "Cervelat", "aisle_name": "Bakery"})
    assert entries_of(client, groceries, st["id"])["Bakery"] == ["Cervelat"]
    assert sausage["category"] == "Dairy"


def test_section_holds_a_sub_category_or_a_starter_tag(client, groceries, migros):
    """Pasta sauces stand with the pasta, the other sauces elsewhere, tinned tuna with the fish tins."""
    st = client.post("/api/stores", json={"name": "Altstadt", "chain_id": migros["id"]}).get_json()
    for name, cats, tags in [
        ("Pasta", ["Pasta", "Sauces/Pasta sauces"], []),
        ("Sauces", ["Sauces"], []),
        ("Tins", ["Tins and jars"], []),
        ("Fish tins", ["Tins and jars/Tinned fish"], []),
        ("Fondue corner", [], ["Fondue und Raclette"]),
    ]:
        body = {"chain_id": migros["id"], "name": name, "categories": cats, "tags": tags}
        assert client.post("/api/aisles", json=body).get_json()["categories"] == cats
    for name in ("Spaghetti", "Pasta sauce", "Ketchup", "Tuna", "Chickpeas", "Raclette"):
        client.post(f"/api/lists/{groceries}/entries", json={"name": name})
    assert entries_of(client, groceries, st["id"]) == {
        "Pasta": ["Spaghetti", "Pasta sauce"],
        "Sauces": ["Ketchup"],
        "Tins": ["Chickpeas"],
        "Fish tins": ["Tuna"],
        "Fondue corner": ["Raclette"],
    }


def test_items_keep_the_order_they_were_given(client, groceries, migros):
    st = client.post("/api/stores", json={"name": "Altstadt", "chain_id": migros["id"]}).get_json()
    for name in ("Milk", "Butter", "Yogurt", "Cream"):
        client.post(f"/api/lists/{groceries}/entries", json={"name": name})
    dairy = next(
        a for a in client.get(f"/api/chains/{migros['id']}/aisles").get_json()["aisles"] if a["name"] == "Dairy"
    )
    assert entries_of(client, groceries, st["id"]) == {"Dairy": ["Milk", "Butter", "Yogurt", "Cream"]}
    # By either name; "Cream" was not given a place and comes last. A branch's own sections start with the order.
    res = client.patch(f"/api/aisles/{dairy['id']}", json={"item_order": ["Joghurt", "butter", "Milk "]})
    assert res.get_json()["item_order"] == ["joghurt", "butter", "milk"]
    assert entries_of(client, groceries, st["id"]) == {"Dairy": ["Yogurt", "Butter", "Milk", "Cream"]}
    client.post(f"/api/stores/{st['id']}/customise")
    assert entries_of(client, groceries, st["id"]) == {"Dairy": ["Yogurt", "Butter", "Milk", "Cream"]}
    # An item is placed by either name too.
    client.put("/api/placements", json={"store_id": st["id"], "item": "Milch", "aisle_name": "Bakery"})
    assert entries_of(client, groceries, st["id"])["Bakery"] == ["Milk"]


def test_tag_moves_between_sections(client, migros):
    aisles = client.get(f"/api/chains/{migros['id']}/aisles").get_json()["aisles"]
    client.patch(f"/api/aisles/{aisles[0]['id']}", json={"tags": ["BBQ"]})
    client.patch(f"/api/aisles/{aisles[1]['id']}", json={"tags": ["bbq", "Asian"]})
    after = {a["name"]: a["tags"] for a in client.get(f"/api/chains/{migros['id']}/aisles").get_json()["aisles"]}
    assert after == {"Fruit and veg": [], "Bakery": ["bbq", "Asian"], "Dairy": []}


def test_customised_branch_keeps_section_tags(client, migros):
    aisles = client.get(f"/api/chains/{migros['id']}/aisles").get_json()["aisles"]
    client.patch(f"/api/aisles/{aisles[2]['id']}", json={"tags": ["Cheese"]})
    b = client.post("/api/stores", json={"name": "Bahnhof", "chain_id": migros["id"]}).get_json()
    own = client.post(f"/api/stores/{b['id']}/customise").get_json()["aisles"]
    assert [a["tags"] for a in own] == [[], [], ["Cheese"]]


def test_store_without_chain(client, groceries):
    st = client.post("/api/stores", json={"name": "Bakery round the corner"}).get_json()
    client.post("/api/aisles", json={"store_id": st["id"], "name": "Counter", "categories": ["Bakery"]})
    add(client, groceries, "Zopf", "Bakery")
    assert titles(client, groceries, st["id"]) == ["Counter"]


def test_list_stores(client, groceries, migros):
    a = client.post("/api/stores", json={"name": "Altstadt", "chain_id": migros["id"]}).get_json()
    r = client.put(f"/api/lists/{groceries}/stores", json={"store_ids": [a["id"], a["id"]]})
    assert [s["label"] for s in r.get_json()] == ["Migros Altstadt"]
    detail = client.get(f"/api/lists/{groceries}").get_json()
    assert detail["store"]["id"] == a["id"]


def test_owner_must_be_one(client, migros):
    st = client.post("/api/stores", json={"name": "Solo"}).get_json()
    r = client.post("/api/aisles", json={"chain_id": migros["id"], "store_id": st["id"], "name": "X"})
    assert r.status_code == 422


def test_auto_store_can_be_turned_off(client, groceries):
    assert client.get("/api/lists").get_json()[0]["auto_store"] is True
    r = client.patch(f"/api/lists/{groceries}", json={"auto_store": False})
    assert r.status_code == 200 and r.get_json()["auto_store"] is False


def test_store_location_is_saved(client, migros):
    st = client.post("/api/stores", json={"chain_id": migros["id"], "name": "Altstadt"}).get_json()
    r = client.patch(f"/api/stores/{st['id']}", json={"latitude": 47.37, "longitude": 8.54})
    assert r.get_json()["latitude"] == 47.37


def test_items_only_at_another_chain_come_last(client, groceries, migros):
    coop = client.post("/api/chains", json={"name": "Coop"}).get_json()
    st = client.post("/api/stores", json={"chain_id": migros["id"], "name": "Altstadt"}).get_json()
    add(client, groceries, "Bread", "Bakery")
    r = client.post(f"/api/lists/{groceries}/entries", json={"name": "Naturaplan tofu", "chain_id": coop["id"]})
    assert r.get_json()["chain_name"] == "Coop"
    add(client, groceries, "Apples", "Fruit and veg")
    groups = client.get(f"/api/lists/{groceries}?store_id={st['id']}").get_json()["groups"]
    assert [g["title"] for g in groups] == ["Fruit and veg", "Bakery", "Coop"]
    assert groups[-1]["only_at"] == "Coop"
    coop_store = client.post("/api/stores", json={"chain_id": coop["id"], "name": "Bahnhof"}).get_json()
    groups = client.get(f"/api/lists/{groceries}?store_id={coop_store['id']}").get_json()["groups"]
    assert all(g["only_at"] is None for g in groups)
