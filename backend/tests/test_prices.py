from datetime import date, timedelta

import httpx
import pytest

from fooddex import open_prices

TODAY = date.today()


@pytest.fixture()
def migros(client):
    return client.post("/api/chains", json={"name": "Migros"}).get_json()


@pytest.fixture()
def coop(client):
    return client.post("/api/chains", json={"name": "Coop"}).get_json()


def add(client, pid, cents, **kw):
    r = client.post(f"/api/products/{pid}/prices", json={"amount_cents": cents, **kw})
    assert r.status_code == 201, r.get_json()
    return r.get_json()


def get(client, pid):
    return client.get(f"/api/products/{pid}/prices").get_json()


def test_usual_price_per_store_is_the_median(client, milk, migros, coop):
    branch = client.post("/api/stores", json={"name": "Altstadt", "chain_id": migros["id"]}).get_json()
    add(client, milk["id"], 180, store_id=branch["id"])
    add(client, milk["id"], 195, store_id=branch["id"])
    add(client, milk["id"], 190, store_id=branch["id"])
    add(client, milk["id"], 210, chain_id=coop["id"])
    data = get(client, milk["id"])
    by_label = {e["label"]: e for e in data["estimates"]}
    assert by_label["Migros Altstadt"]["amount_cents"] == 190
    assert by_label["Migros Altstadt"]["count"] == 3
    assert by_label["Migros Altstadt"]["chain_id"] == migros["id"]
    assert by_label["Coop"]["amount_cents"] == 210
    assert data["estimate"] == {"amount_cents": 192, "source": "own"}
    assert len(data["prices"]) == 4
    assert data["attribution"] is None


def test_old_prices_stay_in_history_but_not_in_the_estimate(client, milk, migros):
    add(client, milk["id"], 150, chain_id=migros["id"], seen_on=(TODAY - timedelta(days=400)).isoformat())
    data = get(client, milk["id"])
    assert data["estimate"] is None
    assert data["estimates"] == []
    assert [p["amount_cents"] for p in data["prices"]] == [150]


def test_store_sets_its_chain_and_price_can_be_deleted(client, milk, migros):
    branch = client.post("/api/stores", json={"name": "Bahnhof", "chain_id": migros["id"]}).get_json()
    p = add(client, milk["id"], 175, store_id=branch["id"], discounted=True)
    assert p["chain_id"] == migros["id"] and p["discounted"] is True
    assert client.delete(f"/api/prices/{p['id']}").status_code == 204
    assert get(client, milk["id"])["prices"] == []


def test_price_checks_its_input(client, milk):
    assert client.post(f"/api/products/{milk['id']}/prices", json={"amount_cents": 0}).status_code == 422
    assert (
        client.post(f"/api/products/{milk['id']}/prices", json={"amount_cents": 100, "store_id": 999}).status_code
        == 404
    )
    assert client.post("/api/products/999/prices", json={"amount_cents": 100}).status_code == 404


def item(i, price, shop="Migros", days_ago=10, currency="CHF", code="7610000000000"):
    return {
        "id": i,
        "product_code": code,
        "price": price,
        "currency": currency,
        "date": (TODAY - timedelta(days=days_ago)).isoformat(),
        "price_is_discounted": False,
        "location": {"osm_brand": shop, "osm_name": f"{shop} Zürich", "osm_address_city": "Zürich"},
    }


def test_open_prices_lookup_keeps_recent_swiss_prices():
    def handler(request):
        assert request.url.path == "/api/v1/prices"
        assert request.url.params["product_code"] == "7610000000000"
        assert request.url.params["currency"] == "CHF"
        return httpx.Response(
            200,
            json={
                "items": [
                    item(1, 1.95),
                    item(2, 2.2, currency="EUR"),
                    item(3, 1.5, days_ago=500),
                    item(4, 2.1, shop="Coop"),
                    item(5, 1.0, code="other"),
                ]
            },
        )

    rows = open_prices.lookup(
        "https://prices.test", "7610000000000", httpx.Client(transport=httpx.MockTransport(handler))
    )
    assert [(r["id"], r["amount_cents"], r["shop"]) for r in rows] == [(1, 195, "Migros"), (4, 210, "Coop")]
    assert rows[0]["city"] == "Zürich"


def test_open_prices_lookup_fails_quietly():
    def handler(request):
        raise httpx.ConnectError("offline")

    client = httpx.Client(transport=httpx.MockTransport(handler))
    assert open_prices.lookup("https://prices.test", "7610000000000", client) is None


def test_open_prices_fill_in_for_stores_without_own_prices(app, client, milk, migros, monkeypatch):
    app.extensions["fooddex_settings"].open_prices_enabled = True
    calls = []

    def fake_lookup(base_url, barcode, client=None):
        calls.append(barcode)
        return [open_prices.parse(item(1, 1.95)), open_prices.parse(item(2, 2.1, shop="Coop"))]

    monkeypatch.setattr(open_prices, "lookup", fake_lookup)
    add(client, milk["id"], 180, chain_id=migros["id"])
    data = get(client, milk["id"])
    assert [(e["label"], e["amount_cents"], e["source"]) for e in data["estimates"]] == [
        ("Migros", 180, "own"),
        ("Coop", 210, "open_prices"),
    ]
    assert data["attribution"].startswith("Open Prices")
    get(client, milk["id"])
    assert calls == ["7610000000000"]  # asked once, then cached for a week


def test_open_prices_switched_off_asks_nothing(client, milk, monkeypatch):
    monkeypatch.setattr(open_prices, "lookup", lambda *a, **k: pytest.fail("asked Open Prices"))
    assert get(client, milk["id"])["estimate"] is None


def test_count_swiss_prices_in_dump():
    import json

    lines = [json.dumps(item(i, 1.0 + i, code=str(i % 2))) for i in range(3)]
    lines.append(json.dumps(item(9, 2.0, currency="EUR")))
    assert open_prices.count(lines) == {"prices": 4, "chf_prices": 3, "chf_last_year": 3, "chf_products": 2}


def test_type_price_range_spans_its_products(client, milk):
    t = client.post("/api/types", json={"name_de": "Testmilch", "category": "Dairy"}).get_json()
    oat = client.post("/api/products", json={"name": "Oat drink 1 l", "category": "Dairy"}).get_json()
    plain = client.post("/api/products", json={"name": "Water 1 l", "category": "Drinks"}).get_json()
    for p in (milk, oat, plain):
        assert client.patch(f"/api/products/{p['id']}", json={"type_id": t["id"]}).status_code == 200
    add(client, milk["id"], 160)
    add(client, oat["id"], 240)
    data = client.get(f"/api/types/{t['id']}/prices").get_json()
    assert (data["min_cents"], data["max_cents"]) == (160, 240)
    assert [p["name"] for p in data["products"]] == ["Milk 1 l", "Oat drink 1 l"]


def test_type_without_prices_has_no_range(client):
    t = client.post("/api/types", json={"name_de": "Leer", "category": "Other"}).get_json()
    data = client.get(f"/api/types/{t['id']}/prices").get_json()
    assert data["min_cents"] is None and data["products"] == []
    assert client.get("/api/types/99999/prices").status_code == 404


def test_list_total_uses_the_chosen_store_and_counts_packs(client, milk, migros, coop):
    lid = client.get("/api/lists").get_json()[0]["id"]
    branch = client.post("/api/stores", json={"name": "Altstadt", "chain_id": migros["id"]}).get_json()
    add(client, milk["id"], 180, store_id=branch["id"])
    add(client, milk["id"], 220, chain_id=coop["id"])
    client.post(
        f"/api/lists/{lid}/entries", json={"name": "Milk 1 l", "product_id": milk["id"], "amount": 2, "unit": "pcs"}
    )
    client.post(f"/api/lists/{lid}/entries", json={"name": "Something new"})
    at_migros = client.get(f"/api/lists/{lid}/total?store_id={branch['id']}").get_json()
    assert (at_migros["total_cents"], at_migros["priced"], at_migros["missing"]) == (360, 1, 1)
    anywhere = client.get(f"/api/lists/{lid}/total").get_json()
    assert anywhere["total_cents"] == 400  # median 200 across stores, twice


def test_list_total_prices_a_type_by_its_products(client, milk):
    lid = client.get("/api/lists").get_json()[0]["id"]
    t = client.post("/api/types", json={"name_de": "Testmilch", "category": "Dairy"}).get_json()
    client.patch(f"/api/products/{milk['id']}", json={"type_id": t["id"]})
    add(client, milk["id"], 170)
    client.post(f"/api/lists/{lid}/entries", json={"name": "Testmilch", "type_id": t["id"]})
    data = client.get(f"/api/lists/{lid}/total").get_json()
    assert (data["total_cents"], data["missing"]) == (170, 0)
    assert client.get("/api/lists/999/total").status_code == 404
