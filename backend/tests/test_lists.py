def test_list_sorted_by_store_order(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    for name, cat in [("Bread", "Bakery"), ("Milk", "Dairy"), ("Apples", "Fruit and veg"), ("Tape", "Other")]:
        client.post(f"/api/lists/{lid}/entries", json={"name": name, "category": cat})
    st = client.post(
        f"/api/lists/{lid}/stores",
        json={"name": "Migros", "branch": "Altstadt", "category_order": ["Fruit and veg", "Dairy", "Bakery"]},
    ).get_json()
    groups = client.get(f"/api/lists/{lid}?store_id={st['id']}").get_json()["groups"]
    assert [g["category"] for g in groups] == ["Fruit and veg", "Dairy", "Bakery", "Other"]


def test_reorder_store_dedupes(client):
    lid = client.post("/api/lists", json={"name": "Hardware"}).get_json()["id"]
    st = client.post(f"/api/lists/{lid}/stores", json={"name": "Hardware store"}).get_json()
    r = client.put(f"/api/stores/{st['id']}/order", json={"category_order": ["Paint", "Garden", "Paint"]})
    assert r.get_json()["category_order"] == ["Paint", "Garden"]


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
