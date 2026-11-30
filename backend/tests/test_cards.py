"""Loyalty cards (#55): own and shared cards, only who added one changes it."""

from tests.test_auth import _member


def test_own_and_shared_cards(client, app):
    mine = client.post(
        "/api/cards", json={"name": "Sample card", "number": "2099000000006", "format": "ean13"}
    ).get_json()
    assert mine["mine"] is True and mine["shared"] is False
    shared = client.post("/api/cards", json={"name": "Home card", "number": "AB-1234", "shared": True}).get_json()
    assert shared["format"] == "code128"

    sam = _member(client, app)
    seen = sam.get("/api/cards").get_json()
    assert [c["name"] for c in seen] == ["Home card"]  # not the owner's own card
    assert seen[0]["mine"] is False
    assert sam.patch(f"/api/cards/{shared['id']}", json={"name": "Mine now"}).status_code == 403
    assert sam.delete(f"/api/cards/{mine['id']}").status_code == 404

    r = client.patch(f"/api/cards/{mine['id']}", json={"shared": True, "name": "Sample card 2"}).get_json()
    assert r["shared"] is True and r["name"] == "Sample card 2"
    assert len(sam.get("/api/cards").get_json()) == 2
    assert client.delete(f"/api/cards/{shared['id']}").status_code == 204
    assert [c["name"] for c in client.get("/api/cards").get_json()] == ["Sample card 2"]


def test_card_numbers_are_checked(client):
    bad = {"name": "X", "number": "12345", "format": "ean13"}
    assert client.post("/api/cards", json=bad).status_code == 422
    assert client.post("/api/cards", json={"name": "X", "number": "   "}).status_code == 422
    assert client.post("/api/cards", json={"name": "X", "number": "Zürich"}).status_code == 422
    ok = client.post("/api/cards", json={"name": "X", "number": "https://example.org/c/1", "format": "qr"})
    assert ok.status_code == 201


def test_card_with_a_chain(client):
    chain = client.post("/api/chains", json={"name": "Sample market"}).get_json()
    c = client.post("/api/cards", json={"name": "Market card", "number": "77", "chain_id": chain["id"]}).get_json()
    assert c["chain_name"] == "Sample market"
    assert client.patch(f"/api/cards/{c['id']}", json={"chain_id": None}).get_json()["chain_id"] is None
