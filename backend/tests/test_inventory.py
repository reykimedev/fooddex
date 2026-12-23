from datetime import date, timedelta

import httpx

from fooddex import off


def test_healthz(client):
    assert client.get("/healthz").get_json() == {"status": "ok"}


def test_add_tops_up_same_batch(client, fridge, milk):
    body = {"product_id": milk["id"], "place_id": fridge["id"], "quantity": 2}
    a = client.post("/api/stock", json=body).get_json()
    b = client.post("/api/stock", json=body).get_json()
    assert a["id"] == b["id"]
    assert b["quantity"] == 4


def test_different_expiry_is_a_new_batch(client, fridge, milk):
    base = {"product_id": milk["id"], "place_id": fridge["id"]}
    a = client.post("/api/stock", json=base | {"expires_on": "2030-01-01"}).get_json()
    b = client.post("/api/stock", json=base | {"expires_on": "2030-02-01"}).get_json()
    assert a["id"] != b["id"]


def test_using_the_last_one_adds_it_to_the_list(client, fridge, milk):
    item = client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"]}).get_json()
    r = client.post(f"/api/stock/{item['id']}/use", json={}).get_json()
    assert r["left"] == 0
    assert r["added_to_list"]["name"] == "Milch"  # the Milk item, not the exact product
    assert r["added_to_list"]["reason"] == "used_up"
    lists = client.get("/api/lists").get_json()
    assert lists[0]["open_count"] == 1


def test_a_used_up_item_stays_at_zero_until_removed(client, fridge, milk):
    soon = (date.today() + timedelta(days=1)).isoformat()
    body = {"product_id": milk["id"], "place_id": fridge["id"], "expires_on": soon}
    item = client.post("/api/stock", json=body).get_json()
    client.post(f"/api/stock/{item['id']}/use", json={})
    rows = client.get(f"/api/places/{fridge['id']}").get_json()["stock"]
    assert [(r["id"], r["quantity"]) for r in rows] == [(item["id"], 0)]
    assert client.get("/api/overview").get_json()["use_soon"] == []  # nothing left to use soon
    # Buying it again fills the same row, with the new date.
    later = (date.today() + timedelta(days=9)).isoformat()
    again = client.post("/api/stock", json=body | {"expires_on": later, "quantity": 2}).get_json()
    assert again["id"] == item["id"] and again["quantity"] == 2 and again["expires_on"] == later
    assert client.delete(f"/api/stock/{item['id']}").status_code == 204
    assert client.get(f"/api/places/{fridge['id']}").get_json()["stock"] == []


def test_overview_shows_what_is_used_up_and_whether_it_is_listed(client, fridge, milk):
    item = client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"]}).get_json()
    client.post(f"/api/stock/{item['id']}/use", json={})  # the last one: on the list by its own rule
    used = client.get("/api/overview").get_json()["used_up"]
    assert [(u["id"], u["on_list"]) for u in used] == [(item["id"], True)]
    entry = client.get("/api/lists/1").get_json()["groups"][0]["entries"][0]
    client.patch(f"/api/entries/{entry['id']}", json={"done": True})
    assert client.get("/api/overview").get_json()["used_up"][0]["on_list"] is False
    client.delete(f"/api/stock/{item['id']}")
    assert client.get("/api/overview").get_json()["used_up"] == []


def test_no_duplicate_list_entry(client, fridge, milk):
    for _ in range(2):
        item = client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"]}).get_json()
        client.post(f"/api/stock/{item['id']}/use", json={})
    assert client.get("/api/lists").get_json()[0]["open_count"] == 1


def test_minimum_stock_restocks(client, fridge):
    p = client.post("/api/products", json={"name": "Coffee beans", "min_stock": 1}).get_json()
    item = client.post("/api/stock", json={"product_id": p["id"], "place_id": fridge["id"], "quantity": 2}).get_json()
    r = client.post(f"/api/stock/{item['id']}/use", json={}).get_json()
    assert r["left"] == 1
    assert r["added_to_list"]["reason"] == "restock"


def _open_count(client) -> int:
    return client.get("/api/lists").get_json()[0]["open_count"]


def test_fill_level_restocks_once(client, fridge):
    """Below 20 %: the last bottle a fifth full puts it on the list, once (#92)."""
    p = client.post("/api/products", json={"name": "Olive oil", "min_fill": 20, "type_id": None}).get_json()
    assert p["min_fill"] == 20
    item = client.post("/api/stock", json={"product_id": p["id"], "place_id": fridge["id"], "quantity": 2}).get_json()
    client.patch(f"/api/stock/{item['id']}", json={"fill_percent": 10})
    assert _open_count(client) == 0  # a full one is still there: 1.1 packages
    client.post(f"/api/stock/{item['id']}/use", json={})  # the open one is gone, the next is full
    assert _open_count(client) == 0
    client.patch(f"/api/stock/{item['id']}", json={"fill_percent": 50})
    assert _open_count(client) == 0
    client.patch(f"/api/stock/{item['id']}", json={"fill_percent": 20})
    assert _open_count(client) == 1
    client.patch(f"/api/stock/{item['id']}", json={"fill_percent": 5})
    assert _open_count(client) == 1  # already on the list


def test_fill_level_off_by_default(client, fridge, milk):
    item = client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"]}).get_json()
    client.patch(f"/api/stock/{item['id']}", json={"fill_percent": 5})
    assert _open_count(client) == 0
    client.patch(f"/api/products/{milk['id']}", json={"min_fill": 10})
    assert client.get(f"/api/products/{milk['id']}").get_json()["min_fill"] == 10
    assert client.patch(f"/api/products/{milk['id']}", json={"min_fill": 95}).status_code == 422


def test_overview_use_soon(client, fridge, milk):
    soon = (date.today() + timedelta(days=1)).isoformat()
    client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"], "expires_on": soon})
    o = client.get("/api/overview").get_json()
    assert o["item_count"] == 1
    assert o["use_soon"][0]["days_left"] == 1
    places = client.get("/api/places").get_json()
    assert places[0]["item_count"] == 1
    assert places[0]["use_soon_count"] == 1


def test_box_label_opens_box(client, fridge):
    client.post(
        "/api/places", json={"name": "Box C3", "kind": "box", "parent_id": fridge["id"], "label_code": "fdx-c3"}
    )
    r = client.get("/api/places/by-label/fdx-c3")
    assert r.status_code == 200
    assert r.get_json()["name"] == "Box C3"


def test_validation_error_format(client):
    r = client.post("/api/places", json={"name": ""})
    assert r.status_code == 422
    err = r.get_json()["error"]
    assert err["code"] == "invalid"
    assert err["details"][0]["field"] == "name"


def test_known_barcode(client, milk):
    r = client.get("/api/products/barcode/7610000000000")
    assert r.get_json()["found"] == "local"


def test_unknown_barcode_without_lookup(client):
    r = client.get("/api/products/barcode/12345678")
    assert r.status_code == 404


def test_off_lookup_parses_product():
    def handler(request):
        return httpx.Response(
            200,
            json={
                "status": 1,
                "product": {
                    "product_name": "Vollmilch",
                    "quantity": "1 l",
                    "brands": "Brand A, Brand B",
                    "categories_tags": ["en:beverages", "en:dairies"],
                },
            },
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    info = off.lookup("https://off.test", "7610000000000", client)
    assert info["name"] == "Vollmilch 1 l"
    assert info["brand"] == "Brand A"
    assert info["category"] == "Dairy"


def test_off_lookup_fails_quietly():
    def handler(request):
        raise httpx.ConnectError("offline")

    client = httpx.Client(transport=httpx.MockTransport(handler))
    assert off.lookup("https://off.test", "7610000000000", client) is None


def test_auto_list_can_be_turned_off(client):
    place = client.post("/api/places", json={"name": "Fridge"}).get_json()
    p = client.post("/api/products", json={"name": "Saffron", "type_id": None}).get_json()
    assert client.get(f"/api/products/{p['id']}").get_json()["auto_list"] is True
    client.patch(f"/api/products/{p['id']}", json={"auto_list": False})
    item = client.post("/api/stock", json={"product_id": p["id"], "place_id": place["id"]}).get_json()
    r = client.post(f"/api/stock/{item['id']}/use", json={"amount": 1}).get_json()
    assert r["left"] == 0 and r["added_to_list"] is None


def test_stock_shows_the_item_look_when_the_product_has_none(client, fridge):
    milk = next(t for t in client.get("/api/types?q=milk").get_json() if t["key"] == "milk")
    p = client.post("/api/products", json={"name": "Whole milk 1 l", "type_id": milk["id"]}).get_json()
    client.patch(f"/api/products/{p['id']}", json={"icon": None, "colour": None})
    client.post("/api/stock", json={"product_id": p["id"], "place_id": fridge["id"], "quantity": 1})
    row = next(i for i in client.get(f"/api/stock?product_id={p['id']}").get_json())
    assert row["icon"] == milk["icon"]
    assert row["colour"] == milk["colour"]


def test_printing_labels_gives_codes_only_to_places_without_one(client, fridge):
    box = client.post("/api/places", json={"name": "Drawer", "parent_id": fridge["id"], "kind": "box"}).get_json()
    client.patch(f"/api/places/{fridge['id']}", json={"label_code": "own-sticker"})
    out = client.post("/api/places/labels", json={"place_ids": [fridge["id"], box["id"]]}).get_json()
    assert out[0]["label_code"] == "own-sticker"
    assert len(out[1]["label_code"]) == 8
    again = client.post("/api/places/labels", json={"place_ids": [box["id"]]}).get_json()
    assert again[0]["label_code"] == out[1]["label_code"]


def test_a_printed_label_link_opens_its_box(client, fridge):
    code = client.post("/api/places/labels", json={"place_ids": [fridge["id"]]}).get_json()[0]["label_code"]
    link = f"https://fooddex.example.ch/l/{code}"
    assert client.get(f"/api/places/by-label/{link}").get_json()["id"] == fridge["id"]
    # Linking a scanned label link stores just its code.
    other = client.post("/api/places", json={"name": "Cellar"}).get_json()
    client.patch(f"/api/places/{fridge['id']}", json={"label_code": None})
    assert client.patch(f"/api/places/{other['id']}", json={"label_code": link}).get_json()["label_code"] == code


def test_labels_need_places(client):
    assert client.post("/api/places/labels", json={"place_ids": []}).status_code == 422
    assert client.post("/api/places/labels", json={"place_ids": [999]}).status_code == 404


def test_stock_takes_the_product_package_size(client, fridge):
    p = client.post("/api/products", json={"name": "Pasta", "package_amount": 500, "package_unit": "g"}).get_json()
    a = client.post("/api/stock", json={"product_id": p["id"], "place_id": fridge["id"]}).get_json()
    assert (a["package_amount"], a["package_unit"], a["fill_percent"]) == (500, "g", None)
    b = client.post("/api/stock", json={"product_id": p["id"], "place_id": fridge["id"]}).get_json()
    assert b["id"] == a["id"] and b["quantity"] == 2
    # Another package size is another batch.
    big = {"product_id": p["id"], "place_id": fridge["id"], "package_amount": 1, "package_unit": "kg"}
    c = client.post("/api/stock", json=big).get_json()
    assert c["id"] != a["id"] and (c["package_amount"], c["package_unit"]) == (1, "kg")


def test_product_keeps_how_many_pieces_a_pack_holds(client):
    six = {"name": "Mineral 6 x 1.5 l", "package_amount": 1.5, "package_unit": "l", "pack_count": 6}
    p = client.post("/api/products", json=six).get_json()
    assert (p["pack_count"], p["package_amount"], p["package_unit"]) == (6, 1.5, "l")
    assert client.patch(f"/api/products/{p['id']}", json={"pack_count": None}).get_json()["pack_count"] is None
    assert client.patch(f"/api/products/{p['id']}", json={"pack_count": 0}).status_code == 422
    assert client.post("/api/products", json={"name": "Pasta"}).get_json()["pack_count"] is None


def test_fill_level_is_set_kept_on_top_up_and_cleared_when_one_is_used(client, fridge):
    p = client.post("/api/products", json={"name": "Paprika", "package_amount": 40, "package_unit": "g"}).get_json()
    item = client.post("/api/stock", json={"product_id": p["id"], "place_id": fridge["id"]}).get_json()
    r = client.patch(f"/api/stock/{item['id']}", json={"fill_percent": 25})
    assert r.status_code == 200 and r.get_json()["fill_percent"] == 25
    topped = client.post("/api/stock", json={"product_id": p["id"], "place_id": fridge["id"]}).get_json()
    assert topped["quantity"] == 2 and topped["fill_percent"] == 25
    client.post(f"/api/stock/{item['id']}/use", json={"amount": 1})
    left = client.get(f"/api/stock?product_id={p['id']}").get_json()[0]
    assert left["quantity"] == 1 and left["fill_percent"] is None


def test_stock_patch_checks_values(client, fridge, milk):
    item = client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"]}).get_json()
    assert client.patch(f"/api/stock/{item['id']}", json={"fill_percent": 120}).status_code == 422
    assert client.patch(f"/api/stock/{item['id']}", json={"quantity": 3}).status_code == 422
    r = client.patch(f"/api/stock/{item['id']}", json={"package_amount": 1, "package_unit": "l"}).get_json()
    assert (r["package_amount"], r["package_unit"]) == (1, "l")
    r = client.patch(f"/api/stock/{item['id']}", json={"package_amount": None}).get_json()
    assert (r["package_amount"], r["package_unit"]) == (None, None)
    assert client.patch("/api/stock/999", json={"fill_percent": 50}).status_code == 404


def _open(client, place, name, fill, **product):
    p = client.post("/api/products", json={"name": name, **product}).get_json()
    item = client.post(
        "/api/stock", json={"product_id": p["id"], "place_id": place["id"], "fill_percent": fill}
    ).get_json()
    return p, item


def test_overview_shows_the_same_thing_open_twice(client, fridge):
    pantry = client.post("/api/places", json={"name": "Pantry"}).get_json()
    p, a = _open(client, fridge, "Paprika", 30)
    b = client.post("/api/stock", json={"product_id": p["id"], "place_id": pantry["id"], "fill_percent": 10}).get_json()
    _open(client, fridge, "Curry", 50)  # open once: not shown
    groups = client.get("/api/overview").get_json()["open_twice"]
    assert [[i["id"] for i in g] for g in groups] == [[b["id"], a["id"]]]


def test_merging_pours_the_open_one_in_and_uses_up_the_empty_package(client, fridge):
    p, a = _open(client, fridge, "Paprika", 30)
    b = client.post(
        "/api/stock",
        json={
            "product_id": p["id"],
            "place_id": fridge["id"],
            "quantity": 2,
            "expires_on": "2030-01-01",
            "fill_percent": 40,
        },
    ).get_json()
    r = client.post(f"/api/stock/{a['id']}/merge", json={"from_id": b["id"]}).get_json()
    assert r["stock"]["fill_percent"] == 70
    left = client.get(f"/api/stock?product_id={p['id']}").get_json()
    rest = next(i for i in left if i["id"] == b["id"])
    assert rest["quantity"] == 1 and rest["fill_percent"] is None
    assert client.get("/api/overview").get_json()["open_twice"] == []


def test_merging_more_than_fits_fills_one_and_keeps_the_rest(client, fridge):
    p, a = _open(client, fridge, "Salt", 80)
    b = client.post(
        "/api/stock",
        json={"product_id": p["id"], "place_id": fridge["id"], "expires_on": "2030-01-01", "fill_percent": 50},
    ).get_json()
    r = client.post(f"/api/stock/{a['id']}/merge", json={"from_id": b["id"]}).get_json()
    assert r["stock"]["fill_percent"] is None
    rest = next(i for i in client.get(f"/api/stock?product_id={p['id']}").get_json() if i["id"] == b["id"])
    assert rest["fill_percent"] == 30


def test_merging_needs_the_same_thing_and_two_open_ones(client, fridge, milk):
    _, a = _open(client, fridge, "Paprika", 30)
    _, c = _open(client, fridge, "Curry", 30)
    assert client.post(f"/api/stock/{a['id']}/merge", json={"from_id": c["id"]}).status_code == 422
    full = client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"]}).get_json()
    assert client.post(f"/api/stock/{full['id']}/merge", json={"from_id": a["id"]}).status_code == 422
