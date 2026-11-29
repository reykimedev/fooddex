def test_note_and_tick_off(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    e = client.post(f"/api/lists/{lid}/entries", json={"name": "Yogurt", "note": "Greek, 500 g"}).get_json()
    assert e["note"] == "Greek, 500 g"
    client.patch(f"/api/entries/{e['id']}", json={"done": True})
    assert client.get("/api/lists").get_json()[0]["open_count"] == 0
    client.post(f"/api/lists/{lid}/clear-done")
    assert client.get(f"/api/lists/{lid}").get_json()["groups"] == []


def test_multiple_lists(client):
    client.get("/api/lists")
    client.post("/api/lists", json={"name": "Hardware"})
    client.post("/api/lists", json={"name": "IKEA"})
    assert [li["name"] for li in client.get("/api/lists").get_json()] == ["Groceries", "Hardware", "IKEA"]


def test_amount_and_unit_remembered_per_item(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    eggs = client.post(f"/api/lists/{lid}/entries", json={"name": "Eggs", "amount": 6}).get_json()
    assert (eggs["amount"], eggs["unit"]) == (6, "pcs")
    apples = client.post(f"/api/lists/{lid}/entries", json={"name": "Apples", "amount": 1, "unit": "kg"}).get_json()
    assert apples["unit"] == "kg"
    # Next time Apples starts in kg.
    client.patch(f"/api/entries/{apples['id']}", json={"done": True})
    client.post(f"/api/lists/{lid}/clear-done")
    again = client.post(f"/api/lists/{lid}/entries", json={"name": "Apples", "amount": 2}).get_json()
    assert (again["amount"], again["unit"]) == (2, "kg")
    # None clears it back to "some"; a bad unit is refused.
    cleared = client.patch(f"/api/entries/{again['id']}", json={"amount": None}).get_json()
    assert cleared["amount"] is None
    assert client.patch(f"/api/entries/{again['id']}", json={"amount": 1, "unit": "bucket"}).status_code == 422
    assert client.patch(f"/api/entries/{again['id']}", json={"amount": -1}).status_code == 422


def test_amount_travels_with_offline_sync(client):
    from uuid import uuid4

    def act(type_, row_uid, **data):
        return {"id": str(uuid4()), "type": type_, "uid": row_uid, "data": data}

    client.get("/api/lists")
    list_uid = client.get("/api/sync/pull?since=0").get_json()["changes"]["lists"][0]["uid"]
    e_uid = str(uuid4())
    res = client.post(
        "/api/sync/push",
        json={"actions": [act("entry.create", e_uid, list_uid=list_uid, name="Milk", amount=2, unit="l")]},
    )
    assert res.get_json()["results"][0]["status"] == "applied"
    client.post("/api/sync/push", json={"actions": [act("entry.update", e_uid, amount=3)]})
    row = next(e for e in client.get("/api/sync/pull?since=0").get_json()["changes"]["entries"] if e["uid"] == e_uid)
    assert (row["amount"], row["unit"]) == (3, "l")
    client.post("/api/sync/push", json={"actions": [act("entry.update", e_uid, amount=None)]})
    row = next(e for e in client.get("/api/sync/pull?since=0").get_json()["changes"]["entries"] if e["uid"] == e_uid)
    assert row["amount"] is None
