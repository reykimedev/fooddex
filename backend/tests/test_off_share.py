"""Opt-in share to Open Food Facts. Nothing here reaches Open Food Facts: the HTTP calls go to a mock."""

import io
import os

import httpx
import pytest
from sqlalchemy import select

from fooddex import off_share
from fooddex.config import Settings
from fooddex.models import OffAccount

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64


@pytest.fixture()
def app(tmp_path):
    from fooddex import create_app

    return create_app(
        Settings(
            database_url="sqlite://",
            off_enabled=False,
            off_builtin=False,
            open_prices_enabled=False,
            builtin_stores=False,
            photo_dir=str(tmp_path / "photos"),
            off_share_enabled=True,
            off_share_base_url="https://off.test",
            secret_key_file=str(tmp_path / "keys" / "secret.key"),
        ),
        create_tables=True,
    )


@pytest.fixture()
def connected(client):
    """The owner connected their own Open Food Facts account."""
    r = client.put("/api/off-share/account", json={"username": "kitchen-owner", "password": "owner-secret"})
    assert r.status_code == 200, r.get_json()
    return r.get_json()


@pytest.fixture()
def made(client, connected):
    """A product made by hand in the scanner, with brand, size and a photo."""
    p = client.post(
        "/api/products",
        json={
            "name": "Hafer Drink",
            "barcode": "7612345678901",
            "brand": "Bio Farm",
            "package_amount": 1,
            "package_unit": "l",
        },
    ).get_json()
    client.post(f"/api/products/{p['id']}/photo", data={"photo": (io.BytesIO(JPEG), "p.jpg")})
    return p


@pytest.fixture()
def off(monkeypatch):
    """Records what would reach Open Food Facts; the product is unknown there."""
    calls = []

    def handler(request: httpx.Request):
        calls.append(request)
        if request.method == "GET":
            return httpx.Response(404, json={"status": 0})
        if request.url.path.endswith("product_jqm2.pl"):
            return httpx.Response(200, json={"status": 1, "status_verbose": "fields saved"})
        return httpx.Response(200, json={"status": "status ok"})

    real = off_share.send

    def send(*args, **kwargs):
        return real(*args, client=httpx.Client(transport=httpx.MockTransport(handler)))

    monkeypatch.setattr(off_share, "send", send)
    return calls


EXPECTED = {"barcode": "7612345678901", "name": "Hafer Drink", "brand": "Bio Farm", "quantity": "1 l"}


def test_preview_shows_exactly_what_is_sent(client, made, off):
    r = client.get(f"/api/products/{made['id']}/off-share").get_json()
    assert r["enabled"] and r["ready"] and not r["dry_run"] and r["blocked"] is None
    assert r["fields"] == EXPECTED
    assert "/api/photos/" in r["photo_url"]
    assert r["shared_at"] is None
    assert off == []  # looking sends nothing


def test_nothing_is_sent_without_confirming(client, made, off):
    r = client.post(f"/api/products/{made['id']}/off-share", json={"fields": EXPECTED})
    assert r.status_code == 422 and r.get_json()["error"]["code"] == "not_confirmed"
    assert off == []


def test_share_sends_fields_and_photo_once(client, made, off):
    r = client.post(f"/api/products/{made['id']}/off-share", json={"confirm": True, "fields": EXPECTED, "lang": "de"})
    assert r.status_code == 200, r.get_json()
    out = r.get_json()
    assert out["photo"] is True and out["preview"]["shared_at"]
    check, fields, photo = off
    assert check.method == "GET" and check.url.path == "/api/v2/product/7612345678901.json"
    form = dict(httpx.QueryParams(fields.content.decode()))
    assert form == {
        "code": "7612345678901",
        "user_id": "kitchen-owner",
        "password": "owner-secret",
        "lang": "de",
        "product_name": "Hafer Drink",
        "brands": "Bio Farm",
        "quantity": "1 l",
    }
    assert photo.url.path == "/cgi/product_image_upload.pl" and b'name="imagefield"' in photo.content
    assert b"front_de" in photo.content and JPEG in photo.content
    # Shared once: the app stops offering it.
    again = client.post(f"/api/products/{made['id']}/off-share", json={"confirm": True, "fields": EXPECTED})
    assert again.status_code == 409 and again.get_json()["error"]["code"] == "already_shared"
    assert client.get(f"/api/products/{made['id']}/off-share").get_json()["photo_sent"] is True


def test_a_product_changed_since_the_preview_is_not_sent(client, made, off):
    client.patch(f"/api/products/{made['id']}", json={"name": "Hafer Drink Barista"})
    r = client.post(f"/api/products/{made['id']}/off-share", json={"confirm": True, "fields": EXPECTED})
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "changed"
    assert off == []


def test_products_open_food_facts_has_are_never_overwritten(client, made, monkeypatch):
    sent = []

    def handler(request):
        sent.append(request)
        return httpx.Response(200, json={"status": 1, "product": {"code": "7612345678901"}})

    real = off_share.send
    monkeypatch.setattr(
        off_share, "send", lambda *a, **k: real(*a, client=httpx.Client(transport=httpx.MockTransport(handler)))
    )
    r = client.post(f"/api/products/{made['id']}/off-share", json={"confirm": True, "fields": EXPECTED})
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "already_on_off"
    assert [q.method for q in sent] == ["GET"]
    assert client.get(f"/api/products/{made['id']}/off-share").get_json()["shared_at"] is None


def test_unreachable_open_food_facts_records_nothing(client, made, monkeypatch):
    def handler(request):
        raise httpx.ConnectError("offline")

    real = off_share.send
    monkeypatch.setattr(
        off_share, "send", lambda *a, **k: real(*a, client=httpx.Client(transport=httpx.MockTransport(handler)))
    )
    r = client.post(f"/api/products/{made['id']}/off-share", json={"confirm": True, "fields": EXPECTED})
    assert r.status_code == 502 and r.get_json()["error"]["code"] == "off_unreachable"
    assert client.get(f"/api/products/{made['id']}/off-share").get_json()["shared_at"] is None


def test_dry_run_sends_nothing_and_needs_no_account(app, client, made, off):
    cfg = app.extensions["fooddex_settings"]
    cfg.off_share_dry_run = True
    client.delete("/api/off-share/account")
    assert client.get(f"/api/products/{made['id']}/off-share").get_json()["ready"] is True
    r = client.post(f"/api/products/{made['id']}/off-share", json={"confirm": True, "fields": EXPECTED})
    assert r.status_code == 200
    assert r.get_json()["dry_run"] is True and r.get_json()["sent"] == {**EXPECTED, "lang": "de"}
    assert off == []
    assert client.get(f"/api/products/{made['id']}/off-share").get_json()["shared_at"] is None


def test_off_by_default_and_needs_an_account(app, client, made, off):
    assert Settings().off_share_enabled is False
    cfg = app.extensions["fooddex_settings"]
    assert client.delete("/api/off-share/account").get_json()["connected"] is False
    preview = client.get(f"/api/products/{made['id']}/off-share").get_json()
    assert preview["ready"] is False and preview["account"] is False
    r = client.post(f"/api/products/{made['id']}/off-share", json={"confirm": True, "fields": EXPECTED})
    assert r.get_json()["error"]["code"] == "off_share_not_set_up"
    cfg.off_share_enabled = False
    assert client.get(f"/api/products/{made['id']}/off-share").get_json()["enabled"] is False
    r = client.post(f"/api/products/{made['id']}/off-share", json={"confirm": True, "fields": EXPECTED})
    assert r.get_json()["error"]["code"] == "off_share_off"
    assert off == []


def test_only_hand_made_products_with_a_barcode(client, off):
    loose = client.post("/api/products", json={"name": "Apples"}).get_json()
    assert client.get(f"/api/products/{loose['id']}/off-share").get_json()["blocked"] == "no_barcode"
    fields = {"barcode": None, "name": "Apples", "brand": None, "quantity": None}
    r = client.post(f"/api/products/{loose['id']}/off-share", json={"confirm": True, "fields": fields})
    assert r.status_code == 409 and off == []


def test_account_password_is_sealed_and_never_returned(app, client, connected):
    assert connected == {**connected, "enabled": True, "connected": True, "username": "kitchen-owner"}
    assert "password" not in str(connected) and "secret" not in str(connected)
    got = client.get("/api/off-share/account").get_json()
    assert got["username"] == "kitchen-owner" and "owner-secret" not in str(got)
    with app.extensions["fooddex_db"].session() as s:
        stored = s.scalar(select(OffAccount))
        assert "owner-secret" not in stored.password_sealed and stored.username == "kitchen-owner"
    key = app.extensions["fooddex_settings"].secret_key_file
    assert os.stat(key).st_mode & 0o077 == 0  # only the server may read the key


def test_account_needs_the_user_name_and_sharing_switched_on(app, client):
    r = client.put("/api/off-share/account", json={"username": "me@example.org", "password": "x"})
    assert r.status_code == 422 and r.get_json()["error"]["code"] == "off_username"
    app.extensions["fooddex_settings"].off_share_enabled = False
    r = client.put("/api/off-share/account", json={"username": "kitchen-owner", "password": "x"})
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "off_share_off"
    assert client.get("/api/off-share/account").get_json()["connected"] is False


def test_each_member_shares_under_their_own_account(app, client, made, off):
    token = client.post("/api/auth/invites").get_json()["token"]
    guest = app.test_client()
    guest.environ_base["HTTP_X_FOODDEX"] = "1"
    joined = guest.post(
        "/api/auth/accept",
        json={"token": token, "username": "sam", "display_name": "Sam", "password": "sam-password-123"},
    )
    assert joined.status_code == 201, joined.get_json()
    # Sam sees the owner's product but has no account of their own yet: nothing goes out.
    assert guest.get("/api/off-share/account").get_json()["connected"] is False
    assert guest.get(f"/api/products/{made['id']}/off-share").get_json()["ready"] is False
    r = guest.post(f"/api/products/{made['id']}/off-share", json={"confirm": True, "fields": EXPECTED})
    assert r.get_json()["error"]["code"] == "off_share_not_set_up" and off == []
    guest.put("/api/off-share/account", json={"username": "sam-off", "password": "sam-secret"})
    r = guest.post(f"/api/products/{made['id']}/off-share", json={"confirm": True, "fields": EXPECTED})
    assert r.status_code == 200, r.get_json()
    form = dict(httpx.QueryParams(off[1].content.decode()))
    assert form["user_id"] == "sam-off" and form["password"] == "sam-secret"
    assert client.get("/api/off-share/account").get_json()["username"] == "kitchen-owner"


def test_a_lost_server_key_asks_to_connect_again(app, client, made, off):
    os.remove(app.extensions["fooddex_settings"].secret_key_file)
    r = client.post(f"/api/products/{made['id']}/off-share", json={"confirm": True, "fields": EXPECTED})
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "off_account_unreadable"
    assert off == []
