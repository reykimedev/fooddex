"""Where items are sold: brand rules, product overrides, "not here", bought-at history, only-here, address search."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest

from fooddex import create_app, geocode
from fooddex.config import Settings
from fooddex.models import StoreRule
from tests.conftest import OWNER


@pytest.fixture()
def shops(client):
    """Groceries shopped at Migros Bahnhof; Coop has a branch too."""
    migros = client.post("/api/chains", json={"name": "Migros"}).get_json()
    coop = client.post("/api/chains", json={"name": "Coop"}).get_json()
    for c in (migros, coop):
        client.post("/api/aisles", json={"chain_id": c["id"], "name": "Dairy", "categories": ["Dairy"]})
    bahnhof = client.post("/api/stores", json={"name": "Bahnhof", "chain_id": migros["id"]}).get_json()
    city = client.post("/api/stores", json={"name": "City", "chain_id": coop["id"]}).get_json()
    lid = client.get("/api/lists").get_json()[0]["id"]
    return {"migros": migros, "coop": coop, "bahnhof": bahnhof, "city": city, "list": lid}


def groups(client, lid, store_id):
    return {
        g["title"]: (g["away"], [e["name"] for e in g["entries"]])
        for g in client.get(f"/api/lists/{lid}?store_id={store_id}").get_json()["groups"]
    }


def add(client, lid, name, **kw):
    return client.post(f"/api/lists/{lid}/entries", json={"name": name, "category": "Dairy", **kw}).get_json()


def test_brand_rule_moves_its_products_to_the_end_elsewhere(client, shops):
    p = client.post("/api/products", json={"name": "Naturaplan Joghurt", "brand": "Naturaplan", "category": "Dairy"})
    product = p.get_json()
    assert product["brand_id"] is not None
    brands = client.get("/api/brands").get_json()
    naturaplan = next(b for b in brands if b["name"] == "Naturaplan")
    r = client.patch(f"/api/brands/{naturaplan['id']}", json={"chain_ids": [shops["coop"]["id"]]})
    assert r.get_json()["chain_ids"] == [shops["coop"]["id"]]
    add(client, shops["list"], "Naturaplan Joghurt", product_id=product["id"])
    add(client, shops["list"], "Milk")
    at_migros = groups(client, shops["list"], shops["bahnhof"]["id"])
    assert at_migros["Coop"] == ("elsewhere", ["Naturaplan Joghurt"])
    assert at_migros["Dairy"][1] == ["Milk"]
    at_coop = groups(client, shops["list"], shops["city"]["id"])
    assert "Naturaplan Joghurt" in at_coop["Dairy"][1]

    # One product can break its brand's rule.
    client.patch(f"/api/products/{product['id']}", json={"sold_anywhere": True})
    assert "Naturaplan Joghurt" in groups(client, shops["list"], shops["bahnhof"]["id"])["Dairy"][1]


def test_never_here_and_out_today_at_one_branch(client, shops):
    add(client, shops["list"], "Oat milk")
    bahnhof = shops["bahnhof"]["id"]
    r = client.post("/api/rules", json={"store_id": bahnhof, "kind": "never", "item": "Oat  Milk"})
    assert r.status_code == 201 and r.get_json()["item"] == "oat milk"
    assert groups(client, shops["list"], bahnhof)["Not at this branch"] == ("never_here", ["Oat milk"])
    assert "Oat milk" in groups(client, shops["list"], shops["city"]["id"])["Dairy"][1]
    client.delete(f"/api/rules/{r.get_json()['id']}")
    rid = client.post("/api/rules", json={"store_id": bahnhof, "kind": "out_today", "item": "oat milk"}).get_json()
    assert groups(client, shops["list"], bahnhof)["Out of stock today"][0] == "out_today"
    # Out of stock is forgotten after a while.
    app = client.application
    with app.extensions["fooddex_db"].session() as s:
        s.get(StoreRule, rid["id"]).created_at = datetime.now(UTC) - timedelta(hours=13)
    assert "Oat milk" in groups(client, shops["list"], bahnhof)["Dairy"][1]


def test_chain_never_by_category_follows_to_branches(client, shops):
    client.post("/api/rules", json={"chain_id": shops["migros"]["id"], "kind": "never", "off_tag": "en:beers"})
    beer = client.post("/api/products", json={"name": "Lager", "category": "Drinks"}).get_json()
    with client.application.extensions["fooddex_db"].session() as s:
        from fooddex.models import Product

        s.get(Product, beer["id"]).off_categories = ["en:beverages", "en:beers"]
    add(client, shops["list"], "Lager", product_id=beer["id"])
    assert groups(client, shops["list"], shops["bahnhof"]["id"])["Not at this branch"][1] == ["Lager"]
    inherited = client.get(f"/api/stores/{shops['bahnhof']['id']}/rules").get_json()
    assert [(r["from"], r["off_tag"]) for r in inherited] == [("chain", "en:beers")]


def test_rules_need_one_place_and_one_subject(client, shops):
    bad = [
        {"kind": "never", "item": "x"},
        {"chain_id": shops["migros"]["id"], "store_id": shops["bahnhof"]["id"], "kind": "never", "item": "x"},
        {"chain_id": shops["migros"]["id"], "kind": "never"},
        {"chain_id": shops["migros"]["id"], "kind": "out_today", "item": "x"},
    ]
    for b in bad:
        assert client.post("/api/rules", json=b).status_code == 422


def test_branch_only_item_and_only_here_views(client, shops):
    bahnhof = shops["bahnhof"]["id"]
    client.post("/api/rules", json={"store_id": bahnhof, "kind": "only", "item": "Birchermüesli"})
    add(client, shops["list"], "Birchermüesli")
    add(client, shops["list"], "Prix Garantie Butter", chain_id=shops["coop"]["id"])
    assert "Birchermüesli" in groups(client, shops["list"], bahnhof)["Dairy"][1]
    at_coop = groups(client, shops["list"], shops["city"]["id"])
    assert at_coop["Migros Bahnhof"] == ("elsewhere", ["Birchermüesli"])
    only = client.get(f"/api/stores/{bahnhof}/only").get_json()
    assert [(o["kind"], o["name"], o["at"]) for o in only] == [("item", "birchermüesli", "store")]
    coop_only = client.get(f"/api/chains/{shops['coop']['id']}/only").get_json()
    assert [(o["kind"], o["name"]) for o in coop_only] == [("entry", "Prix Garantie Butter")]


def test_ticking_off_in_a_branch_feeds_where_to_get_it(client, shops):
    e = add(client, shops["list"], "Tofu")
    r = client.patch(f"/api/entries/{e['id']}", json={"done": True, "store_id": shops["city"]["id"]})
    assert r.status_code == 200
    e2 = add(client, shops["list"], "Tofu")
    where = client.get(f"/api/entries/{e2['id']}/where?store_id={shops['bahnhof']['id']}").get_json()
    assert [b["label"] for b in where["bought"]] == ["Coop City"]
    # Not where it was bought when that branch never has it any more.
    client.post("/api/rules", json={"store_id": shops["city"]["id"], "kind": "never", "item": "tofu"})
    assert client.get(f"/api/entries/{e2['id']}/where").get_json()["bought"] == []


def test_sync_not_here_and_ticking_off(client, shops):
    e = add(client, shops["list"], "Quark")
    store_uid = client.get("/api/sync/pull?since=0").get_json()["changes"]["stores"]
    bahnhof_uid = next(st["uid"] for st in store_uid if st["id"] == shops["bahnhof"]["id"])
    rule_uid = str(uuid.uuid4())
    actions = [
        {"id": str(uuid.uuid4()), "type": "rule.create", "uid": rule_uid,
         "data": {"store_uid": bahnhof_uid, "kind": "out_today", "item": "Quark"}},
        {"id": str(uuid.uuid4()), "type": "entry.update", "uid": e_uid(client, e["id"]),
         "data": {"done": True, "store_uid": bahnhof_uid}},
    ]  # fmt: skip
    res = client.post("/api/sync/push", json={"actions": actions}).get_json()["results"]
    assert [r["status"] for r in res] == ["applied", "applied"]
    pulled = client.get("/api/sync/pull?since=0").get_json()["changes"]
    assert [r["item"] for r in pulled["rules"]] == ["quark"]
    e2 = add(client, shops["list"], "Quark")
    # Out of stock there today, so not suggested until the rule goes.
    assert client.get(f"/api/entries/{e2['id']}/where").get_json()["bought"] == []
    delete = {"id": str(uuid.uuid4()), "type": "rule.delete", "uid": rule_uid, "data": {}}
    assert client.post("/api/sync/push", json={"actions": [delete]}).get_json()["results"][0]["status"] == "applied"
    assert client.get("/api/sync/pull?since=0").get_json()["changes"].get("rules", []) == []
    assert client.get(f"/api/entries/{e2['id']}/where").get_json()["bought"][0]["label"] == "Migros Bahnhof"


def e_uid(client, eid):
    return next(
        x["uid"] for x in client.get("/api/sync/pull?since=0").get_json()["changes"]["entries"] if x["id"] == eid
    )


def test_builtin_brands_and_migros_alcohol_rule():
    app = create_app(
        Settings(database_url="sqlite://", off_enabled=False, open_prices_enabled=False), create_tables=True
    )
    c = app.test_client()
    c.environ_base["HTTP_X_FOODDEX"] = "1"
    assert c.post("/api/auth/setup", json=OWNER).status_code == 201
    chains = {ch["builtin_key"]: ch for ch in c.get("/api/chains").get_json()["chains"]}
    assert chains["migros"]["website"].startswith("https://www.migros.ch/")
    brands = {b["name"]: b for b in c.get("/api/brands").get_json()}
    assert brands["Naturaplan"]["chain_ids"] == sorted(chains[k]["id"] for k in ("coop", "coop-pronto", "coop-online"))
    never = c.get(f"/api/rules?chain_id={chains['migros']['id']}").get_json()
    assert "en:alcoholic-beverages" in {r["off_tag"] for r in never if r["kind"] == "never"}
    # A scanned Naturaplan product finds the built-in brand by its Open Food Facts tag.
    p = c.post("/api/products", json={"name": "Bio Milch", "brand": "Coop Naturaplan Bio"}).get_json()
    with app.extensions["fooddex_db"].session() as s:
        from fooddex.models import Product

        prod = s.get(Product, p["id"])
        prod.off_data = {"brands_tags": ["naturaplan"]}
    assert c.get(f"/api/products/{p['id']}").get_json()["brand_id"] == brands["Naturaplan"]["id"]


def test_address_search(client, monkeypatch):
    monkeypatch.setattr(
        geocode, "search", lambda base, q: [{"label": "Bahnhofplatz 1, Bern", "latitude": 46.9, "longitude": 7.4}]
    )
    r = client.get("/api/geocode?q=Bahnhofplatz Bern").get_json()
    assert r == {"enabled": True, "results": [{"label": "Bahnhofplatz 1, Bern", "latitude": 46.9, "longitude": 7.4}]}
    assert client.get("/api/geocode?q=ab").status_code == 422


def test_geocode_parses_nominatim_and_fails_quietly():
    import httpx

    def handler(request):
        assert request.url.params["countrycodes"] == "ch"
        return httpx.Response(200, json=[{"display_name": "Coop, Bern", "lat": "46.95", "lon": "7.44"}, {"bad": 1}])

    ok = geocode.search(
        "https://nominatim.example", "Coop Bern", client=httpx.Client(transport=httpx.MockTransport(handler))
    )
    assert ok == [{"label": "Coop, Bern", "latitude": 46.95, "longitude": 7.44}]
    down = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(503)))
    assert geocode.search("https://nominatim.example", "Coop Bern", client=down) == []
