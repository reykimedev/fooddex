"""Well-rated products come back: offered for the list when they run out, preferred for their type."""

from tests.test_types import open_entries, stock, type_named, use


def rate(client, product, stars):
    assert client.put(f"/api/history/product/{product['id']}/rating", json={"stars": stars}).status_code == 200


def unlisted(client, name):
    """A product without a list rule: running out puts nothing on the list."""
    p = client.post("/api/products", json={"name": name}).get_json()
    return client.patch(f"/api/products/{p['id']}", json={"auto_list": False}).get_json()


def never_buy(client, product):
    client.put(f"/api/history/product/{product['id']}/never-buy", json={"never_buy": True})


def test_used_up_well_rated_product_is_offered_for_the_list(client, fridge):
    chips = unlisted(client, "Zorbo crunch bar")
    item = stock(client, chips, fridge, 2)
    rate(client, chips, 5)
    # One left: nothing to offer yet.
    assert use(client, item)["suggest"] is None
    r = use(client, item)
    assert r["added_to_list"] is None and r["suggest"] == {"product_id": chips["id"], "stars": 5.0}
    assert open_entries(client) == []  # only offered, not added


def test_no_offer_when_listed_rated_low_or_never_buy(client, fridge):
    listed = client.post("/api/products", json={"name": "Butter"}).get_json()  # auto-list on: the rule adds it
    rate(client, listed, 5)
    r = use(client, stock(client, listed, fridge))
    assert r["added_to_list"] and r["suggest"] is None
    meh = unlisted(client, "Cola light")
    rate(client, meh, 3)
    assert use(client, stock(client, meh, fridge))["suggest"] is None
    banned = unlisted(client, "Crackers")
    rate(client, banned, 5)
    never_buy(client, banned)
    assert use(client, stock(client, banned, fridge))["suggest"] is None


def test_type_entry_links_the_best_rated_product(client, fridge):
    mustard = type_named(client, "Mustard")
    mild = client.post("/api/products", json={"name": "Mild mustard", "type_id": mustard["id"]}).get_json()
    hot = client.post("/api/products", json={"name": "Hot mustard", "type_id": mustard["id"]}).get_json()
    best = client.post("/api/products", json={"name": "Dijon mustard", "type_id": mustard["id"]}).get_json()
    rate(client, mild, 4)
    rate(client, hot, 2)
    rate(client, best, 5)
    never_buy(client, best)  # the best-rated one is skipped while it is never buy
    r = use(client, stock(client, hot, fridge))
    assert r["added_to_list"]["type_id"] == mustard["id"]
    assert r["added_to_list"]["product_id"] == mild["id"]


def test_never_buy_usual_product_gives_way(client, fridge):
    milk = type_named(client, "Milk")
    whole = client.post("/api/products", json={"name": "Whole milk 1 l", "type_id": milk["id"]}).get_json()
    client.patch(f"/api/types/{milk['id']}", json={"preferred_product_id": whole["id"]})
    never_buy(client, whole)
    r = use(client, stock(client, whole, fridge))
    assert r["added_to_list"]["product_id"] is None  # any milk, not the never-buy one
