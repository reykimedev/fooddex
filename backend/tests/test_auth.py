from datetime import UTC, datetime, timedelta

from fooddex.models import AuthSession
from tests.conftest import OWNER, TEST_DB


def test_everything_needs_sign_in(anon):
    assert anon.get("/api/places").status_code == 401
    assert anon.get("/api/auth/status").get_json() == {"setup_needed": True}


def test_setup_only_once(client, app):
    other = app.test_client()
    other.environ_base["HTTP_X_FOODDEX"] = "1"
    r = other.post("/api/auth/setup", json=OWNER | {"username": "intruder"})
    assert r.status_code == 409
    assert other.get("/api/auth/status").get_json() == {"setup_needed": False}


def test_setup_signs_in_owner(client):
    me = client.get("/api/auth/me").get_json()["user"]
    assert me["username"] == "owner" and me["role"] == "owner"


def test_short_password_refused(anon):
    r = anon.post("/api/auth/setup", json=OWNER | {"password": "short"})
    assert r.status_code == 422


def test_login_logout(client, app):
    client.post("/api/auth/logout")
    assert client.get("/api/places").status_code == 401
    r = client.post("/api/auth/login", json={"username": "Owner", "password": OWNER["password"]})
    assert r.status_code == 200
    assert r.get_json()["token"] is None  # browsers only get the cookie
    assert client.get("/api/places").status_code == 200


def test_app_gets_bearer_token(client, app):
    r = client.post("/api/auth/login", json={"username": "owner", "password": OWNER["password"], "client": "app"})
    token = r.get_json()["token"]
    phone = app.test_client()
    assert phone.get("/api/places", headers={"Authorization": f"Bearer {token}"}).status_code == 200
    # No CSRF header needed with a bearer token.
    r = phone.post("/api/lists", json={"name": "IKEA"}, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 201


def test_cookie_write_needs_csrf_header(client):
    del client.environ_base["HTTP_X_FOODDEX"]
    assert client.post("/api/lists", json={"name": "IKEA"}).status_code == 403
    assert client.get("/api/lists").status_code == 200


def test_wrong_password_and_rate_limit(anon, client):
    client.post("/api/auth/logout")
    for _ in range(5):
        assert client.post("/api/auth/login", json={"username": "owner", "password": "nope"}).status_code == 401
    r = client.post("/api/auth/login", json={"username": "owner", "password": OWNER["password"]})
    assert r.status_code == 429


def test_rate_limit_follows_the_account_across_addresses(anon, client):
    client.post("/api/auth/logout")
    for i in range(5):
        r = client.post(
            "/api/auth/login",
            json={"username": "owner", "password": "nope"},
            environ_base={"REMOTE_ADDR": f"203.0.113.{i}", "HTTP_X_FOODDEX": "1"},
        )
        assert r.status_code == 401
    r = client.post("/api/auth/login", json={"username": "owner", "password": OWNER["password"]})
    assert r.status_code == 429


def test_proxy_hops_read_the_client_address():
    from flask import request

    from fooddex.app import create_app
    from fooddex.config import Settings

    app = create_app(Settings(database_url=TEST_DB, proxy_hops=1), create_tables=True)
    seen = {}

    @app.get("/whoami")
    def whoami():
        seen["addr"] = request.remote_addr
        return ""

    app.test_client().get("/whoami", environ_base={"REMOTE_ADDR": "10.0.0.1", "HTTP_X_FORWARDED_FOR": "198.51.100.7"})
    assert seen["addr"] == "198.51.100.7"


def test_expired_session(client, app):
    db = app.extensions["fooddex_db"]
    with db.session(1) as s:
        for sess in s.query(AuthSession):
            sess.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    assert client.get("/api/places").status_code == 401


def test_invite_flow(client, app):
    link = client.post("/api/auth/invites").get_json()
    guest = app.test_client()
    guest.environ_base["HTTP_X_FOODDEX"] = "1"
    new = {"token": link["token"], "username": "sam", "display_name": "Sam", "password": "another long one"}
    r = guest.post("/api/auth/accept", json=new)
    assert r.status_code == 201
    assert guest.get("/api/auth/me").get_json()["user"]["role"] == "member"
    # One use only.
    assert app.test_client().post("/api/auth/accept", json=new | {"username": "sam2"}).status_code == 410
    # Members can't invite.
    assert guest.post("/api/auth/invites").status_code == 403


def test_app_gets_a_token_when_joining(client, anon):
    token = client.post("/api/auth/invites").get_json()["token"]
    r = anon.post(
        "/api/auth/accept",
        json={
            "token": token,
            "username": "kim",
            "display_name": "Kim",
            "password": "long enough pass",
            "client": "app",
        },
    )
    assert r.status_code == 201 and r.get_json()["token"]


def _phone(client, app):
    """The owner signed in on a phone as well: returns a client using its bearer token."""
    r = client.post("/api/auth/login", json={"username": "owner", "password": OWNER["password"], "client": "app"})
    phone = app.test_client()
    phone.environ_base["HTTP_AUTHORIZATION"] = f"Bearer {r.get_json()['token']}"
    return phone


def _member(client, app):
    token = client.post("/api/auth/invites").get_json()["token"]
    guest = app.test_client()
    guest.environ_base["HTTP_X_FOODDEX"] = "1"
    new = {"token": token, "username": "sam", "display_name": "Sam", "password": "another long one"}
    assert guest.post("/api/auth/accept", json=new).status_code == 201
    return guest


def test_change_display_name(client):
    r = client.patch("/api/auth/me", json={"display_name": "Kim"})
    assert r.status_code == 200 and r.get_json()["user"]["display_name"] == "Kim"
    assert client.get("/api/auth/me").get_json()["user"]["display_name"] == "Kim"
    assert client.patch("/api/auth/me", json={"display_name": ""}).status_code == 422


def test_change_password_signs_out_other_devices(client, app):
    phone = _phone(client, app)
    r = client.post("/api/auth/password", json={"current_password": "wrong", "new_password": "a new long password"})
    assert r.status_code == 403
    r = client.post(
        "/api/auth/password", json={"current_password": OWNER["password"], "new_password": "a new long password"}
    )
    assert r.status_code == 200 and r.get_json() == {"signed_out": 1}
    assert phone.get("/api/places").status_code == 401
    assert client.get("/api/places").status_code == 200  # this one stays signed in
    client.post("/api/auth/logout")
    ok = {"username": "owner", "password": "a new long password"}
    assert client.post("/api/auth/login", json=ok).status_code == 200


def test_list_and_revoke_devices(client, app):
    phone = _phone(client, app)
    devices = client.get("/api/auth/sessions").get_json()
    assert [d["client"] for d in devices] == ["app", "web"]
    assert [d["current"] for d in devices] == [False, True]
    assert client.delete(f"/api/auth/sessions/{devices[0]['id']}").status_code == 204
    assert phone.get("/api/places").status_code == 401


def test_cannot_revoke_someone_elses_device(client, app):
    guest = _member(client, app)
    mine = client.get("/api/auth/sessions").get_json()[0]["id"]
    assert guest.delete(f"/api/auth/sessions/{mine}").status_code == 404
    assert client.get("/api/places").status_code == 200


def test_members_and_removal(client, app):
    guest = _member(client, app)
    people = client.get("/api/auth/members").get_json()
    assert [(p["username"], p["role"]) for p in people] == [("owner", "owner"), ("sam", "member")]
    sam = people[1]["id"]
    assert guest.delete(f"/api/auth/members/{people[0]['id']}").status_code == 403
    owner = people[0]["id"]
    assert client.delete(f"/api/auth/members/{owner}").status_code == 409
    assert client.delete(f"/api/auth/members/{sam}").status_code == 204
    assert guest.get("/api/places").status_code == 401
    assert [p["username"] for p in client.get("/api/auth/members").get_json()] == ["owner"]
