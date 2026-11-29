from datetime import UTC, datetime, timedelta

from fooddex.models import AuthSession
from tests.conftest import OWNER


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

    app = create_app(Settings(database_url="sqlite://", proxy_hops=1), create_tables=True)
    seen = {}

    @app.get("/whoami")
    def whoami():
        seen["addr"] = request.remote_addr
        return ""

    app.test_client().get("/whoami", environ_base={"REMOTE_ADDR": "10.0.0.1", "HTTP_X_FORWARDED_FOR": "198.51.100.7"})
    assert seen["addr"] == "198.51.100.7"


def test_expired_session(client, app):
    db = app.extensions["fooddex_db"]
    with db.session() as s:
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
