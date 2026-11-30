from datetime import date, timedelta

import pytest


@pytest.fixture()
def store(client):
    c = client.post("/api/chains", json={"name": "Migros"}).get_json()
    for name, cats in [("Bakery", ["Bakery"]), ("Dairy", ["Dairy"]), ("Snacks", ["Snacks"])]:
        client.post("/api/aisles", json={"chain_id": c["id"], "name": name, "categories": cats})
    return client.post("/api/stores", json={"name": "Altstadt", "chain_id": c["id"]}).get_json()


@pytest.fixture()
def groceries(client):
    return client.get("/api/lists").get_json()[0]["id"]


def product(client, name, category):
    p = client.post("/api/products", json={"name": name, "category": category}).get_json()
    client.post(f"/api/history/product/{p['id']}")
    return p


def found(client, store, lid=None):
    q = f"store_id={store['id']}" + (f"&list_id={lid}" if lid else "")
    return [
        (m["product"]["name"], m["reason"], m["aisle"]) for m in client.get(f"/api/history/store-match?{q}").get_json()
    ]


def test_liked_products_in_an_aisle_the_list_walks(client, store, groceries):
    yoghurt = product(client, "Yoghurt nature", "Dairy")
    rolls = product(client, "Bread rolls", "Bakery")
    for p in (yoghurt, rolls):
        client.put(f"/api/history/product/{p['id']}/rating", json={"stars": 5})
    assert found(client, store, groceries) == []  # nothing on the list: no aisle is walked
    client.post(f"/api/lists/{groceries}/entries", json={"name": "Butter", "category": "Dairy"})
    assert found(client, store, groceries) == [("Yoghurt nature", "in_aisle", "Dairy")]
    # Rated down: no longer liked.
    client.put(f"/api/history/product/{yoghurt['id']}/rating", json={"stars": 2})
    assert found(client, store, groceries) == []


def test_skips_products_at_home_on_the_list_or_never_buy(client, store, groceries, fridge):
    y = product(client, "Yoghurt nature", "Dairy")
    client.put(f"/api/history/product/{y['id']}/rating", json={"stars": 5})
    client.post(f"/api/lists/{groceries}/entries", json={"name": "Butter", "category": "Dairy"})
    sid = client.post("/api/stock", json={"product_id": y["id"], "place_id": fridge["id"]}).get_json()["id"]
    assert found(client, store, groceries) == []  # some at home
    client.delete(f"/api/stock/{sid}")
    e = client.post(f"/api/lists/{groceries}/entries", json={"name": y["name"], "product_id": y["id"]}).get_json()
    assert found(client, store, groceries) == []  # already on the list
    client.delete(f"/api/entries/{e['id']}")
    assert len(found(client, store, groceries)) == 1
    client.put(f"/api/history/product/{y['id']}/never-buy", json={"never_buy": True})
    assert found(client, store, groceries) == []


def test_on_sale_at_this_store_or_chain(client, store, fridge):
    chips = product(client, "Zorbo crunch bar", "Snacks")
    client.post("/api/stock", json={"product_id": chips["id"], "place_id": fridge["id"]})
    old = (date.today() - timedelta(days=30)).isoformat()
    client.post(
        f"/api/products/{chips['id']}/prices",
        json={"amount_cents": 199, "store_id": store["id"], "discounted": True, "seen_on": old},
    )
    assert found(client, store) == []  # an old sale is over
    client.post(
        f"/api/products/{chips['id']}/prices", json={"amount_cents": 199, "store_id": store["id"], "discounted": True}
    )
    [m] = client.get(f"/api/history/store-match?store_id={store['id']}").get_json()
    # On sale shows even with some at home and without a rating: a chance to stock up.
    assert m["reason"] == "on_sale" and m["aisle"] == "Snacks" and m["amount_cents"] == 199 and "ratings" not in m
    client.post(f"/api/products/{chips['id']}/prices", json={"amount_cents": 299, "store_id": store["id"]})
    assert found(client, store) == []  # the latest price is the full one again
    other = client.post("/api/stores", json={"name": "Bahnhof", "chain_id": store["chain_id"]}).get_json()
    client.post(
        f"/api/products/{chips['id']}/prices",
        json={"amount_cents": 149, "chain_id": store["chain_id"], "discounted": True},
    )
    assert found(client, other) == [("Zorbo crunch bar", "on_sale", "Snacks")]  # chain-wide sale
    client.put(f"/api/history/product/{chips['id']}/never-buy", json={"never_buy": True})
    assert found(client, other) == []


def test_unknown_store(client):
    assert client.get("/api/history/store-match?store_id=999").status_code == 404
