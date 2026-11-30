from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine

ROOT = Path(__file__).resolve().parent.parent


def _member(client, app):
    token = client.post("/api/auth/invites").get_json()["token"]
    sam = app.test_client()
    sam.environ_base["HTTP_X_FOODDEX"] = "1"
    new = {"token": token, "username": "sam", "display_name": "Sam", "password": "another long one"}
    assert sam.post("/api/auth/accept", json=new).status_code == 201
    return sam


def test_putting_in_stock_starts_the_history(client, fridge, milk):
    assert client.get("/api/history").get_json() == []
    client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"], "quantity": 2})
    client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"], "quantity": 1})
    [h] = client.get("/api/history").get_json()
    assert h["product"]["id"] == milk["id"] and h["times_added"] == 2 and h["last_added_at"]
    assert [s["quantity"] for s in h["stock"]] == [3]


def test_history_stays_when_the_stock_is_gone(client, fridge, milk):
    sid = client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"]}).get_json()["id"]
    client.delete(f"/api/stock/{sid}")
    h = client.get("/api/history/barcode/7610000000000").get_json()
    assert h["in_history"] and h["stock"] == [] and h["product"]["in_stock"] == 0


def test_ticking_off_a_product_on_the_list_counts_as_bought(client, milk):
    lid = client.get("/api/lists").get_json()[0]["id"]
    any_bread = client.post(f"/api/lists/{lid}/entries", json={"name": "Bread"}).get_json()
    e = client.post(f"/api/lists/{lid}/entries", json={"name": "Milk", "product_id": milk["id"]}).get_json()
    client.patch(f"/api/entries/{any_bread['id']}", json={"done": True})
    client.patch(f"/api/entries/{e['id']}", json={"done": True})
    [h] = client.get("/api/history").get_json()
    # Bought, not put away yet: nothing in stock.
    assert h["product"]["id"] == milk["id"] and h["last_bought_at"] and h["times_added"] == 0 and h["stock"] == []


def test_add_to_history_by_hand(client, milk):
    url = f"/api/history/product/{milk['id']}"
    assert not client.get(url).get_json()["in_history"]
    r = client.post(url)
    assert r.status_code == 201 and r.get_json()["in_history"] and r.get_json()["times_added"] == 0
    # Adding again changes nothing; it says it was there already.
    assert client.post(url).status_code == 200
    assert [h["product"]["id"] for h in client.get("/api/history").get_json()] == [milk["id"]]
    assert client.post("/api/history/product/999").status_code == 404


def test_check_by_barcode_adds_nothing(client):
    r = client.get("/api/history/barcode/7610000000099")
    assert r.status_code == 404 and r.get_json()["found"] is None
    assert client.get("/api/products").get_json() == []
    assert client.get("/api/history/barcode/12").status_code == 422


def test_each_member_rates_on_their_own(client, app, milk):
    sam = _member(client, app)
    url = f"/api/history/product/{milk['id']}/rating"
    assert client.put(url, json={"stars": 5, "note": "  creamy  "}).status_code == 200
    h = sam.put(url, json={"stars": 2}).get_json()
    assert h["in_history"] and h["average_stars"] == 3.5
    assert h["my_rating"]["stars"] == 2 and h["my_rating"]["note"] is None
    mine = client.get(f"/api/history/product/{milk['id']}").get_json()
    assert mine["my_rating"] == mine["my_rating"] | {"stars": 5, "note": "creamy", "user_name": "Owner"}
    # A note alone is fine; nothing at all removes the rating.
    assert sam.put(url, json={"note": "too sweet"}).get_json()["my_rating"]["stars"] is None
    h = sam.put(url, json={}).get_json()
    assert h["my_rating"] is None and [r["user_name"] for r in h["ratings"]] == ["Owner"]
    assert client.put(url, json={"stars": 6}).status_code == 422


def test_anyone_sets_never_buy_without_a_rating(client, app, milk):
    sam = _member(client, app)
    url = f"/api/history/product/{milk['id']}/never-buy"
    h = sam.put(url, json={"never_buy": True}).get_json()
    assert h["never_buy"] and h["never_buy_by"] == "Sam" and h["ratings"] == []
    # It is the household's flag: the owner sees it and can clear it.
    assert client.get("/api/history?never_buy=1").get_json()[0]["product"]["id"] == milk["id"]
    h = client.put(url, json={"never_buy": False}).get_json()
    assert not h["never_buy"] and h["never_buy_by"] is None


def test_search_finds_name_brand_barcode_and_item(client, fridge):
    types = client.get("/api/types?q=Mustard").get_json()
    p = client.post(
        "/api/products",
        json={
            "name": "Dijon",
            "brand": "Thomy",
            "barcode": "7610000000123",
            "type_id": types[0]["id"] if types else None,
        },
    ).get_json()
    client.post("/api/stock", json={"product_id": p["id"], "place_id": fridge["id"]})
    for q in ("dij", "thomy", "7610000000123"):
        assert [h["product"]["id"] for h in client.get(f"/api/history?q={q}").get_json()] == [p["id"]]
    assert client.get("/api/history?q=milk").get_json() == []


def test_migration_backfills_scanned_stocked_and_bought(tmp_path):
    url = f"sqlite:///{tmp_path / 'hist.db'}"
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "migrations"))
    cfg.set_main_option("sqlalchemy.url", url)
    command.upgrade(cfg, "0013")
    engine = create_engine(url)
    t = "'2026-11-01 10:00:00'"
    rest = "0, 1, 0, '[]', '[]', '[]', '[]', '{}', '{}'"
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO products (id, uid, rev, name, barcode, category, source, created_at, min_stock, auto_list,"
            " sold_anywhere, off_categories, labels, allergens, traces, nutrition, off_data) VALUES"
            f" (1, 'p1', 0, 'Scanned', '7610000000001', 'Other', 'off', {t}, {rest}),"
            f" (2, 'p2', 0, 'Stocked', NULL, 'Other', 'manual', {t}, {rest}),"
            f" (3, 'p3', 0, 'Typed only', NULL, 'Other', 'manual', {t}, {rest})"
        )
        conn.exec_driver_sql(
            "INSERT INTO places (id, uid, rev, name, kind, icon, colour, position)"
            " VALUES (1, 'pl', 0, 'Fridge', 'place', 'jar', 'mint', 0)"
        )
        conn.exec_driver_sql(
            "INSERT INTO stock_items (id, uid, rev, product_id, place_id, quantity, unit, added_at) VALUES"
            " (1, 's1', 0, 2, 1, 0, 'pcs', '2026-11-20 09:00:00'), (2, 's2', 0, 2, 1, 1, 'pcs', '2026-11-25 09:00:00')"
        )
    command.upgrade(cfg, "head")
    with engine.connect() as conn:
        rows = conn.exec_driver_sql(
            "SELECT product_id, times_added, last_added_at, never_buy, last_bought_at"
            " FROM product_history ORDER BY product_id"
        ).all()
    assert [(r[0], r[1], r[3]) for r in rows] == [(1, 0, 0), (2, 2, 0)]
    assert rows[0][2] is None and str(rows[1][2]).startswith("2026-11-25")


def _bought_weeks_ago(app, pid, weeks, times=1, first_weeks=None):
    from datetime import UTC, datetime, timedelta

    from fooddex.models import ProductHistory

    now = datetime.now(UTC)
    with app.extensions["fooddex_db"].session(1) as s:
        h = s.query(ProductHistory).filter_by(product_id=pid).one()
        h.last_added_at = now - timedelta(weeks=weeks)
        h.first_seen_at = now - timedelta(weeks=first_weeks if first_weeks is not None else weeks)
        h.times_added = times


def test_buy_again_suggests_liked_products_whose_usual_gap_has_passed(client, app, fridge, milk):
    sid = client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"]}).get_json()["id"]
    client.put(f"/api/history/product/{milk['id']}/rating", json={"stars": 5})
    assert client.get("/api/history/buy-again").get_json() == []  # there is some at home
    client.delete(f"/api/stock/{sid}")
    _bought_weeks_ago(app, milk["id"], weeks=1)
    assert client.get("/api/history/buy-again").get_json() == []  # bought a week ago, usual gap 3 weeks
    _bought_weeks_ago(app, milk["id"], weeks=4)
    [p] = client.get("/api/history/buy-again").get_json()
    assert p["id"] == milk["id"] and "ratings" not in p  # the product only
    # Bought every week for ten weeks: one week without is enough.
    _bought_weeks_ago(app, milk["id"], weeks=1, times=10, first_weeks=10)
    assert [p["id"] for p in client.get("/api/history/buy-again").get_json()] == [milk["id"]]


def test_buy_again_skips_disliked_never_buy_and_listed(client, app, fridge, milk):
    sid = client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"]}).get_json()["id"]
    client.delete(f"/api/stock/{sid}")
    _bought_weeks_ago(app, milk["id"], weeks=6)
    assert client.get("/api/history/buy-again").get_json() == []  # bought once, never rated
    client.put(f"/api/history/product/{milk['id']}/rating", json={"stars": 2})
    assert client.get("/api/history/buy-again").get_json() == []  # not liked
    client.put(f"/api/history/product/{milk['id']}/rating", json={"stars": 5})
    lid = client.get("/api/lists").get_json()[0]["id"]
    e = client.post(f"/api/lists/{lid}/entries", json={"name": "Milk", "type_id": milk["type_id"]}).get_json()
    assert client.get("/api/history/buy-again").get_json() == []  # "any milk" is on the list
    client.delete(f"/api/entries/{e['id']}")
    assert len(client.get("/api/history/buy-again").get_json()) == 1
    client.put(f"/api/history/product/{milk['id']}/never-buy", json={"never_buy": True})
    assert client.get("/api/history/buy-again").get_json() == []
