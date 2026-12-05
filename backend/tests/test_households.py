"""Several households on one server: each sees and changes only its own rows."""

from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, select
from werkzeug.security import generate_password_hash

from fooddex import households
from fooddex.db import Base
from fooddex.models import Household, ItemType, User
from tests.conftest import OWNER

ROOT = Path(__file__).resolve().parent.parent
OTHER = {"username": "nina", "display_name": "Nina", "password": "another long password"}

# Tables that are not one household's: the households themselves, sign-in sessions (found by token before
# the household is known), server jobs and the shared Open Prices and Open Food Facts data. list_stores
# links a household's list to its stores and is reached only through them.
NOT_OWNED = {
    "households", "auth_sessions", "job_runs", "open_prices", "open_price_fetches", "off_products", "list_stores"
}  # fmt: skip


@pytest.fixture()
def other(app):
    """A second household with its own owner, signed in with a session cookie."""
    database = app.extensions["fooddex_db"]
    with database.session(None) as s:
        home = households.create(s, app.extensions["fooddex_settings"], name="Flat")
        s.add(
            User(
                household_id=home.id,
                username=OTHER["username"],
                display_name=OTHER["display_name"],
                password_hash=generate_password_hash(OTHER["password"]),
                role="owner",
            )
        )
    c = app.test_client()
    c.environ_base["HTTP_X_FOODDEX"] = "1"
    assert c.post("/api/auth/login", json={"username": "nina", "password": OTHER["password"]}).status_code == 200
    return c


def test_every_household_table_has_household_id():
    missing = {t.name for t in Base.metadata.sorted_tables if "household_id" not in t.c} - NOT_OWNED
    assert missing == set(), f"add household_id (fooddex.models.Owned) to {missing}"


def test_households_dont_see_each_other(client, other, fridge, milk):
    assert other.get("/api/places").get_json() == []
    assert other.get(f"/api/places/{fridge['id']}").status_code == 404
    assert other.get(f"/api/products/{milk['id']}").status_code == 404
    assert other.patch(f"/api/places/{fridge['id']}", json={"name": "Mine"}).status_code == 404
    assert other.delete(f"/api/places/{fridge['id']}").status_code == 404
    assert client.get(f"/api/places/{fridge['id']}").get_json()["name"] == "Fridge"
    members = other.get("/api/auth/members").get_json()
    assert [m["username"] for m in members] == ["nina"]


def test_same_barcode_and_names_in_two_households(client, other, milk):
    r = other.post("/api/products", json={"name": "Milk 1 l", "barcode": milk["barcode"], "category": "Dairy"})
    assert r.status_code == 201
    assert other.post("/api/places", json={"name": "Fridge"}).status_code == 201


def test_each_household_has_its_own_starter_data(app, client, other):
    database = app.extensions["fooddex_db"]
    ids = database.household_ids()
    assert len(ids) == 2
    for hid in ids:
        with database.session(hid) as s:
            keys = list(s.scalars(select(ItemType.key).where(ItemType.key == "milk")))
            assert keys == ["milk"]
    # A rename in one household stays there.
    milk_type = next(t for t in client.get("/api/types?q=milk").get_json() if t.get("key") == "milk")
    assert client.patch(f"/api/types/{milk_type['id']}", json={"name_en": "Moo"}).status_code == 200
    theirs = next(t for t in other.get("/api/types?q=milk").get_json() if t.get("key") == "milk")
    assert theirs["name_en"] == "Milk" and theirs["id"] != milk_type["id"]


def test_sync_is_per_household(client, other, fridge):
    mine = client.get("/api/sync/pull?since=0").get_json()
    theirs = other.get("/api/sync/pull?since=0").get_json()
    assert any(p["name"] == "Fridge" for p in mine["changes"]["places"])
    assert not theirs["changes"].get("places")
    before = theirs["cursor"]
    client.post("/api/places", json={"name": "Cellar"})
    assert other.get(f"/api/sync/pull?since={before}").get_json()["cursor"] == before


def test_reminder_job_counts_each_households_changes(app, client, other, fridge, milk):
    """The job writes synced reminders for every household in one go (#260): each counter moves on its own."""
    from datetime import UTC, datetime

    from fooddex.reminders import make_reminders

    other.post("/api/places", json={"name": "Shelf", "check_every_days": 7})
    client.patch(f"/api/places/{fridge['id']}", json={"check_every_days": 7})
    mine, theirs = (c.get("/api/sync/pull?since=0").get_json()["cursor"] for c in (client, other))
    with app.extensions["fooddex_db"].session(None) as s:
        make_reminders(s, datetime.now(UTC))
    a = client.get(f"/api/sync/pull?since={mine}").get_json()
    b = other.get(f"/api/sync/pull?since={theirs}").get_json()
    assert [r["title"] for r in a["changes"]["reminders"]] == ["Fridge"] and a["cursor"] > mine
    assert [r["title"] for r in b["changes"]["reminders"]] == ["Shelf"] and b["cursor"] > theirs


def test_list_cannot_link_another_households_store(client, other):
    chain = other.post("/api/chains", json={"name": "Corner shop"}).get_json()
    store = other.post("/api/stores", json={"name": "Corner", "chain_id": chain["id"]}).get_json()
    groceries = client.get("/api/lists").get_json()[0]["id"]
    r = client.put(f"/api/lists/{groceries}/stores", json={"store_ids": [store["id"]]})
    assert r.status_code in (200, 404, 422)
    assert client.get(f"/api/lists/{groceries}").get_json().get("store") is None


def test_first_owner_takes_the_empty_household(app, anon):
    assert anon.post("/api/auth/setup", json=OWNER).status_code == 201
    database = app.extensions["fooddex_db"]
    with database.session(None) as s:
        assert s.scalar(select(User.household_id)) == 1
        assert len(s.scalars(select(Household)).all()) == 1


def test_existing_data_becomes_household_one(tmp_path):
    url = f"sqlite:///{tmp_path / 'one.db'}"
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "migrations"))
    cfg.set_main_option("sqlalchemy.url", url)
    command.upgrade(cfg, "0020")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO users (id, username, display_name, password_hash, role, created_at) "
            "VALUES (1, 'mike', 'Mike', 'x', 'owner', '2026-11-30')"
        )
        conn.exec_driver_sql(
            "INSERT INTO places (id, uid, rev, name, kind, icon, colour, label_code, position) "
            "VALUES (1, 'p1', 3, 'Fridge', 'place', 'milk', 'sky', 'BOX-1', 0)"
        )
        conn.exec_driver_sql(
            "INSERT INTO products (id, uid, rev, name, barcode, category, min_stock, auto_list, source, created_at, "
            "off_categories, labels, allergens, traces, nutrition, off_data, sold_anywhere) VALUES "
            "(1, 'r1', 3, 'Milk', '7610000000000', 'Dairy', 0, 1, 'manual', '2026-11-30', "
            "'[]', '[]', '[]', '[]', '{}', '{}', 0)"
        )
        conn.exec_driver_sql(
            "INSERT INTO stock_items (id, uid, rev, product_id, place_id, quantity, unit, added_at) "
            "VALUES (1, 's1', 3, 1, 1, 2, 'pcs', '2026-11-30')"
        )
        conn.exec_driver_sql("UPDATE sync_state SET rev = 3 WHERE id = 1")
        conn.exec_driver_sql("INSERT INTO builtin_chains_seen (key, added_at) VALUES ('migros', '2026-11-30')")
    command.upgrade(cfg, "head")
    with engine.connect() as conn:
        assert conn.exec_driver_sql("SELECT id, name FROM households").all() == [(1, "Home")]
        for table in ("users", "places", "products", "stock_items", "builtin_chains_seen"):
            assert conn.exec_driver_sql(f"SELECT household_id FROM {table}").scalars().all() == [1], table
        assert conn.exec_driver_sql("SELECT household_id, rev FROM sync_state").all() == [(1, 3)]
        assert conn.exec_driver_sql("SELECT label_code FROM places").scalar() == "BOX-1"
        uniques = {tuple(u["column_names"]) for u in inspect(conn).get_unique_constraints("products")}
        assert ("household_id", "barcode") in uniques and ("barcode",) not in uniques
