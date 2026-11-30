"""Open Food Facts answers are kept once for the server; each household still gets its own product."""

from datetime import UTC, datetime, timedelta

import pytest
from werkzeug.security import generate_password_hash

from fooddex import create_app, households, off, off_cache
from fooddex.config import Settings
from fooddex.models import User
from tests.conftest import OWNER, TEST_DB

CODE = "7610000000001"
MILK = {"name": "Vollmilch", "brand": "Alpenland", "category": "Dairy", "off_categories": ["en:milks"]}


@pytest.fixture()
def setup(monkeypatch):
    app = create_app(
        Settings(database_url=TEST_DB, off_enabled=True, off_builtin=False, builtin_stores=False),
        create_tables=True,
    )
    asked: list[str] = []

    def lookup(_base, code, client=None):
        asked.append(code)
        return dict(MILK) if code == CODE else None

    monkeypatch.setattr(off, "lookup", lookup)

    def browser():
        c = app.test_client()
        c.environ_base["HTTP_X_FOODDEX"] = "1"
        return c

    mine = browser()
    assert mine.post("/api/auth/setup", json=OWNER).status_code == 201
    with app.extensions["fooddex_db"].session(None) as s:
        home = households.create(s, app.extensions["fooddex_settings"], name="Flat")
        s.add(User(household_id=home.id, username="nina", display_name="Nina",
                   password_hash=generate_password_hash("another long password"), role="owner"))  # fmt: skip
    theirs = browser()
    login = {"username": "nina", "password": "another long password"}
    assert theirs.post("/api/auth/login", json=login).status_code == 200
    clients = [mine, theirs]
    return app, clients, asked


def test_second_household_is_answered_from_the_cache(setup):
    _, (mine, theirs), asked = setup
    a = mine.get(f"/api/products/barcode/{CODE}").get_json()
    b = theirs.get(f"/api/products/barcode/{CODE}").get_json()
    assert asked == [CODE]
    assert a["found"] == b["found"] == "open_food_facts"
    assert a["name"] == b["name"] == "Vollmilch" and a["id"] != b["id"]


def test_a_households_fix_stays_with_it(setup):
    _, (mine, theirs), _ = setup
    a = mine.get(f"/api/products/barcode/{CODE}").get_json()
    assert mine.patch(f"/api/products/{a['id']}", json={"name": "Milk (ours)"}).status_code == 200
    assert theirs.get(f"/api/products/barcode/{CODE}").get_json()["name"] == "Vollmilch"


def test_unknown_barcodes_are_asked_again_after_an_hour(setup):
    app, _, asked = setup
    database = app.extensions["fooddex_db"]
    now = datetime.now(UTC)
    with database.session(None) as s:
        assert off_cache.lookup(s, "x", "40000000", now) is None
        assert off_cache.lookup(s, "x", "40000000", now + timedelta(minutes=30)) is None
        assert off_cache.lookup(s, "x", "40000000", now + timedelta(hours=2)) is None
        assert off_cache.lookup(s, "x", CODE, now)["name"] == "Vollmilch"
        assert off_cache.lookup(s, "x", CODE, now + timedelta(days=29))["name"] == "Vollmilch"
    assert asked == ["40000000", "40000000", CODE]
