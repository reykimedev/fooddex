"""Loyalty cards (#55): own and shared cards, only who added one changes it."""

from tests.test_auth import _member
from tests.test_sync import _row, act, push, uid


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


def test_cards_offline_reach_only_who_may_see_them(client, app):
    """Cards are synced (#261): added and edited offline, and a member's own card stays off the others' phones."""
    sam = _member(client, app)
    since = sam.get("/api/sync/pull?since=0").get_json()["cursor"]
    card, theirs = uid(), uid()
    results = push(
        client,
        act("card.create", card, name="Sample card", number=" 2099000000006 ", format="ean13"),
        act("card.create", uid(), name="Bad", number="123", format="ean13"),
    )
    assert [r["status"] for r in results] == ["applied", "rejected"]
    assert [c["number"] for c in client.get("/api/cards").get_json()] == ["2099000000006"]
    assert _row(client, "cards", uid=card)["user_id"] is not None
    # Not shared: Sam's phone never gets it.
    assert sam.get("/api/sync/pull?since=0").get_json()["changes"]["cards"] == []

    push(client, act("card.update", card, shared=True))
    pulled = sam.get(f"/api/sync/pull?since={since}").get_json()
    assert [c["uid"] for c in pulled["changes"]["cards"]] == [card]
    since = pulled["cursor"]
    # Only who added it changes or removes it.
    assert [r["status"] for r in push(sam, act("card.update", card, name="Mine now"), act("card.delete", card))] == [
        "rejected",
        "rejected",
    ]
    push(sam, act("card.create", theirs, name="Sam's card", number="XY-1"))
    push(client, act("card.update", card, shared=False))
    pulled = sam.get(f"/api/sync/pull?since={since}").get_json()
    # Made private again: it leaves Sam's phone.
    assert {"table": "cards", "uid": card} in pulled["deleted"]
    assert [c["uid"] for c in pulled["changes"]["cards"]] == [theirs]
    push(client, act("card.delete", card), act("card.delete", card))
    assert client.get("/api/cards").get_json() == []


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
