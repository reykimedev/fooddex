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
