"""Favourites: a star on items and products, shown on Home with what is at home and whether it is listed."""

from uuid import uuid4


def type_named(client, name):
    return next(t for t in client.get("/api/types").get_json() if name in (t["name_en"], t["name_de"]))


def favourites(client):
    return client.get("/api/overview").get_json()["favourites"]


def test_nothing_is_a_favourite_at_first(client, milk):
    assert client.get(f"/api/products/{milk['id']}").get_json()["favourite"] is False
    assert type_named(client, "Eggs")["favourite"] is False
    assert favourites(client) == []


def test_starring_an_item_and_a_product(client, fridge, milk):
    eggs = type_named(client, "Eggs")
    assert client.patch(f"/api/types/{eggs['id']}", json={"favourite": True}).get_json()["favourite"] is True
    assert client.patch(f"/api/products/{milk['id']}", json={"favourite": True}).get_json()["favourite"] is True
    client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"], "quantity": 2})

    got = {(f["kind"], f["id"]): f for f in favourites(client)}
    assert set(got) == {("type", eggs["id"]), ("product", milk["id"])}
    assert got[("product", milk["id"])]["in_stock"] == 2
    assert got[("type", eggs["id"])]["in_stock"] == 0
    assert not any(f["on_list"] for f in got.values())

    client.patch(f"/api/products/{milk['id']}", json={"favourite": False})
    assert [f["kind"] for f in favourites(client)] == ["type"]


def test_a_favourite_shows_when_it_is_on_a_list(client, milk):
    eggs = type_named(client, "Eggs")
    client.patch(f"/api/types/{eggs['id']}", json={"favourite": True})
    client.patch(f"/api/products/{milk['id']}", json={"favourite": True})
    list_id = client.get("/api/lists").get_json()[0]["id"]
    client.post(f"/api/lists/{list_id}/entries", json={"name": "Eggs", "type_id": eggs["id"]})
    client.post(f"/api/lists/{list_id}/entries", json={"name": milk["name"], "product_id": milk["id"]})
    assert all(f["on_list"] for f in favourites(client))


def test_a_hidden_item_is_no_favourite(client):
    eggs = type_named(client, "Eggs")
    client.patch(f"/api/types/{eggs['id']}", json={"favourite": True})
    client.patch(f"/api/types/{eggs['id']}", json={"hidden": True})
    assert favourites(client) == []


def test_offline_star_syncs(client, milk):
    changes = client.get("/api/sync/pull?since=0").get_json()["changes"]
    product = next(p for p in changes["products"] if p["id"] == milk["id"])
    eggs = next(t for t in changes["types"] if t["name_en"] == "Eggs")
    assert product["favourite"] is False
    actions = [
        {"id": str(uuid4()), "type": "product.update", "uid": product["uid"], "data": {"favourite": True}},
        {"id": str(uuid4()), "type": "type.update", "uid": eggs["uid"], "data": {"favourite": True}},
    ]
    results = client.post("/api/sync/push", json={"actions": actions}).get_json()["results"]
    assert [r["status"] for r in results] == ["applied", "applied"]
    assert {f["kind"] for f in favourites(client)} == {"type", "product"}
