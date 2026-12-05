"""Sign-up: on a server that takes them, anyone can make a household of their own."""

import pytest

from fooddex import create_app
from fooddex.config import Settings
from tests.conftest import OWNER, TEST_DB

NEW = {"username": "nina", "display_name": "Nina", "password": "another long password", "household_name": "Flat"}


@pytest.fixture()
def open_app():
    return create_app(
        Settings(database_url=TEST_DB, off_enabled=False, off_builtin=False, builtin_stores=False, signup="open"),
        create_tables=True,
    )


def browser(app):
    c = app.test_client()
    c.environ_base["HTTP_X_FOODDEX"] = "1"
    return c


def test_signup_is_closed_by_default(anon):
    assert anon.get("/api/auth/status").get_json()["signup_open"] is False
    r = anon.post("/api/auth/signup", json=NEW)
    assert r.status_code == 403 and r.get_json()["error"]["code"] == "signup_closed"


def test_signup_makes_a_separate_household(open_app):
    owner = browser(open_app)
    assert owner.post("/api/auth/setup", json=OWNER).status_code == 201
    owner.post("/api/places", json={"name": "Fridge"})
    nina = browser(open_app)
    assert nina.get("/api/auth/status").get_json() == {"setup_needed": False, "signup_open": True}
    r = nina.post("/api/auth/signup", json=NEW)
    assert r.status_code == 201 and r.get_json()["user"]["role"] == "owner"
    assert nina.get("/api/places").get_json() == []
    assert [m["username"] for m in nina.get("/api/auth/members").get_json()] == ["nina"]
    assert any(t.get("key") == "milk" for t in nina.get("/api/types?q=milk").get_json())


def test_signup_needs_a_free_username(open_app):
    assert browser(open_app).post("/api/auth/setup", json=OWNER).status_code == 201
    r = browser(open_app).post("/api/auth/signup", json={**NEW, "username": OWNER["username"]})
    assert r.status_code == 409


def test_signups_per_address_are_limited(open_app):
    c = browser(open_app)
    codes = [c.post("/api/auth/signup", json={**NEW, "username": f"user{i}"}).status_code for i in range(7)]
    assert codes[:5] == [201] * 5 and codes[5:] == [429, 429]


def test_owner_names_the_household(client):
    assert client.get("/api/auth/household").get_json()["name"] == "Home"
    r = client.patch("/api/auth/household", json={"name": "  Sunny flat "})
    assert r.status_code == 200 and r.get_json()["name"] == "Sunny flat"
    assert client.get("/api/auth/household").get_json()["name"] == "Sunny flat"


def test_members_cannot_rename_the_household(client, app):
    token = client.post("/api/auth/invites").get_json()["token"]
    member = app.test_client()
    member.environ_base["HTTP_X_FOODDEX"] = "1"
    joined = member.post(
        "/api/auth/accept",
        json={"token": token, "username": "kid", "display_name": "Kid", "password": "long enough pw"},
    )
    assert joined.status_code == 201
    assert member.get("/api/auth/household").get_json()["name"] == "Home"
    assert member.patch("/api/auth/household", json={"name": "Mine"}).status_code == 403
