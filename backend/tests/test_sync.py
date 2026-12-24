"""Offline sync: pull what changed, push queued actions, and the merge rule for each conflict."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest


def uid() -> str:
    return str(uuid4())


def pull(client, since=0):
    res = client.get(f"/api/sync/pull?since={since}")
    assert res.status_code == 200
    return res.get_json()


def push(client, *actions):
    res = client.post("/api/sync/push", json={"actions": list(actions)})
    assert res.status_code == 200, res.get_json()
    return res.get_json()["results"]


def act(type_, row_uid, **data):
    return {"id": uid(), "type": type_, "uid": row_uid, "data": data}


def test_an_old_category_from_a_phone_does_not_come_back(client):
    now = at(minutes=0)
    lists = client.get("/api/lists").get_json()
    lst = pull(client)["changes"]["lists"][0]["uid"] if lists else uid()
    if not lists:
        push(client, act("list.create", lst, name="Groceries"))
    res = push(
        client,
        stamped(now, "entry.create", uid(), list_uid=lst, name="Grandpa's lunch", category="Meat and fish"),
        stamped(now, "store.create", store := uid(), name="Corner shop"),
        stamped(now, "aisle.create", uid(), store_uid=store, name="Fresh", categories=["Fruit and veg", "Eggs"]),
    )
    assert [r["status"] for r in res] == ["applied"] * 3, res
    rows = pull(client)["changes"]
    assert not {"Meat and fish", "Fruit and veg"} & {c["key"] for c in rows["categories"]}
    assert "Meat" in {e["category"] for e in rows["entries"]}
    assert ["Fruit", "Vegetables", "Dried fruit", "Eggs"] in [a["categories"] for a in rows["aisles"]]


def at(**ago):
    """A phone stamp: now minus `ago` (negative for the future)."""
    return (datetime.now(UTC) - timedelta(**ago)).isoformat()


def stamped(when, type_, row_uid, **data):
    return act(type_, row_uid, **data) | {"at": when}


@pytest.fixture()
def groceries(client):
    lists = pull(client)["changes"]["lists"]
    if not lists:
        client.get("/api/lists")  # makes the default list
        lists = pull(client)["changes"]["lists"]
    return lists[0]["uid"]


def entry(client, entry_uid):
    rows = [e for e in pull(client)["changes"]["entries"] if e["uid"] == entry_uid]
    return rows[0] if rows else None


# Pull


def test_first_pull_gets_everything_with_uids(client, fridge, milk):
    data = pull(client)
    assert data["reset"] is True
    assert data["cursor"] > 0
    place = data["changes"]["places"][0]
    assert place["name"] == "Fridge" and len(place["uid"]) == 36
    assert data["changes"]["products"][0]["barcode"] == "7610000000000"


def test_pull_since_gets_only_changes_and_deletes(client, groceries):
    first = pull(client)
    lid = first["changes"]["lists"][0]["id"]
    e = client.post(f"/api/lists/{lid}/entries", json={"name": "Bread"}).get_json()
    data = pull(client, first["cursor"])
    assert data["reset"] is False
    assert [x["name"] for x in data["changes"]["entries"]] == ["Bread"]
    assert data["changes"]["lists"] == []
    bread_uid = data["changes"]["entries"][0]["uid"]
    assert data["changes"]["entries"][0]["list_uid"] == groceries

    client.delete(f"/api/entries/{e['id']}")
    after = pull(client, data["cursor"])
    assert after["deleted"] == [{"table": "entries", "uid": bread_uid}]
    assert after["changes"]["entries"] == []


def test_pull_from_the_future_reloads(client, groceries):
    assert pull(client, 10_000)["reset"] is True


def test_list_carries_its_store_uids(client, groceries):
    store = client.post("/api/stores", json={"name": "Bakery"}).get_json()
    lid = pull(client)["changes"]["lists"][0]["id"]
    assert client.put(f"/api/lists/{lid}/stores", json={"store_ids": [store["id"]]}).status_code == 200
    data = pull(client)
    store_uid = data["changes"]["stores"][0]["uid"]
    assert data["changes"]["lists"][0]["store_uids"] == [store_uid]


# Push


def test_offline_add_then_tick_uses_the_phone_uid(client, groceries):
    e = uid()
    results = push(
        client,
        act("entry.create", e, list_uid=groceries, name="Milk", category="Dairy"),
        act("entry.update", e, done=True),
    )
    assert [r["status"] for r in results] == ["applied", "applied"]
    row = entry(client, e)
    assert row["name"] == "Milk" and row["done"] is True


def test_resending_an_action_applies_it_once(client, groceries):
    a = act("entry.create", uid(), list_uid=groceries, name="Eggs")
    push(client, a)
    again = push(client, a)
    assert again[0]["status"] == "applied"
    names = [x["name"] for x in pull(client)["changes"]["entries"]]
    assert names.count("Eggs") == 1


def test_different_fields_both_stay(client, groceries):
    e = uid()
    push(client, act("entry.create", e, list_uid=groceries, name="Apples"))
    push(client, act("entry.update", e, done=True))  # Mike ticks
    push(client, act("entry.update", e, note="the red ones"))  # someone else adds a note
    row = entry(client, e)
    assert row["done"] is True and row["note"] == "the red ones"


def test_same_field_later_wins(client, groceries):
    e = uid()
    push(client, act("entry.create", e, list_uid=groceries, name="Apples"))
    push(client, act("entry.update", e, note="green"), act("entry.update", e, note="red"))
    assert entry(client, e)["note"] == "red"


def test_newer_change_wins_even_when_it_arrives_first(client, groceries):
    e = uid()
    push(client, stamped(at(days=3), "entry.create", e, list_uid=groceries, name="Apples"))
    push(client, stamped(at(days=1), "entry.update", e, note="Tuesday"))
    # Made offline on Monday, synced after Tuesday's edit: its note loses, its tick still counts.
    [r] = push(client, stamped(at(days=2), "entry.update", e, note="Monday", done=True))
    assert r["status"] == "applied" and r["kept"] == ["note"]
    row = entry(client, e)
    assert row["note"] == "Tuesday" and row["done"] is True


def test_offline_change_older_than_a_web_edit_loses(client, groceries):
    e = uid()
    push(client, stamped(at(days=2), "entry.create", e, list_uid=groceries, name="Pears"))
    eid = entry(client, e)["id"]
    assert client.patch(f"/api/entries/{eid}", json={"note": "from the web"}).status_code == 200
    [r] = push(client, stamped(at(hours=1), "entry.update", e, note="from the phone"))
    assert r["kept"] == ["note"]
    assert entry(client, e)["note"] == "from the web"
    push(client, stamped(at(seconds=-1), "entry.update", e, note="later on the phone"))
    assert entry(client, e)["note"] == "later on the phone"


def test_change_made_after_the_row_beats_nothing_older(client, fridge):
    # A place renamed offline: the rename is newer than the place, so it wins.
    place = pull(client)["changes"]["places"][0]["uid"]
    [r] = push(client, stamped(at(seconds=-1), "place.update", place, name="Big fridge"))
    assert "kept" not in r
    [r] = push(client, stamped(at(days=1), "place.update", place, name="Old name"))
    assert r["kept"] == ["name"]
    assert pull(client)["changes"]["places"][0]["name"] == "Big fridge"


def test_a_clock_far_ahead_is_cut_back(client, groceries):
    e = uid()
    push(client, act("entry.create", e, list_uid=groceries, name="Plums"))
    push(client, stamped("2100-01-01T00:00:00Z", "entry.update", e, note="from a phone set to 2100"))
    # Cut back to a minute ahead of the server, so a change a little over a minute from now still wins.
    push(client, stamped(at(seconds=-65), "entry.update", e, note="right"))
    assert entry(client, e)["note"] == "right"


def test_unstamped_changes_keep_arrival_order(client, groceries):
    # An app from before stamps: the last to arrive wins, as before.
    e = uid()
    push(client, stamped(at(days=1), "entry.create", e, list_uid=groceries, name="Figs"))
    push(client, stamped(at(seconds=-1), "entry.update", e, note="new"))
    push(client, act("entry.update", e, note="old app"))
    assert entry(client, e)["note"] == "old app"


def test_sync_answers_carry_the_server_clock(client, groceries):
    before = datetime.now(UTC)
    clock = datetime.fromisoformat(pull(client)["clock"])
    assert clock >= before - timedelta(seconds=1)
    res = client.post("/api/sync/push", json={"actions": []}).get_json()
    assert datetime.fromisoformat(res["clock"]) >= clock
    assert "stamps" not in pull(client)["changes"]["lists"][0]


def test_stock_used_offline_still_adds_up(client, stocked):
    push(client, stamped(at(seconds=-1), "stock.use", stocked["stock"], amount=1))
    push(client, stamped(at(days=1), "stock.use", stocked["stock"], amount=1))  # older, synced later: still counts
    assert pull(client)["changes"]["stock"][0]["quantity"] == 1


def test_two_people_add_the_same_item(client, groceries):
    first, second = uid(), uid()
    push(client, act("entry.create", first, list_uid=groceries, name="Milch", note="1 l"))
    results = push(
        client,
        act("entry.create", second, list_uid=groceries, name="milch", note="lactose free"),
        act("entry.update", second, done=True),  # the second phone ticks its own copy
    )
    assert results[0] == {"id": results[0]["id"], "uid": second, "status": "merged", "into": first}
    assert results[1]["status"] == "applied"
    rows = [x for x in pull(client)["changes"]["entries"] if x["name"].lower() == "milch"]
    assert len(rows) == 1
    assert rows[0]["note"] == "1 l; lactose free" and rows[0]["done"] is True


def test_delete_wins_over_edit(client, groceries):
    e = uid()
    push(client, act("entry.create", e, list_uid=groceries, name="Butter"))
    push(client, act("entry.delete", e))
    results = push(client, act("entry.update", e, done=True), act("entry.delete", e))
    assert results[0]["status"] == "skipped" and results[0]["code"] == "deleted"
    assert results[1]["status"] == "applied"
    assert entry(client, e) is None


def test_clear_done_keeps_entries_someone_unticked(client, groceries):
    a, b = uid(), uid()
    push(
        client,
        act("entry.create", a, list_uid=groceries, name="Rice"),
        act("entry.create", b, list_uid=groceries, name="Salt"),
        act("entry.update", a, done=True),
        act("entry.update", b, done=True),
    )
    push(client, act("entry.update", b, done=False))  # unticked on another phone
    push(client, act("list.clear_done", groceries, entry_uids=[a, b]))
    assert entry(client, a) is None
    assert entry(client, b)["done"] is False


def test_adding_to_a_deleted_list_is_rejected(client, groceries):
    hardware = uid()
    push(client, act("list.create", hardware, name="Hardware"))
    push(client, act("list.delete", hardware))
    results = push(client, act("entry.create", uid(), list_uid=hardware, name="Screws"))
    assert results[0]["status"] == "rejected" and results[0]["code"] == "deleted"


def test_invalid_action_is_rejected_and_the_rest_goes_on(client, groceries):
    results = push(
        client,
        act("entry.create", uid(), list_uid=groceries, name=""),
        act("entry.create", uid(), list_uid=groceries, name="Tea"),
    )
    assert results[0]["status"] == "rejected" and results[0]["code"] == "invalid"
    assert results[1]["status"] == "applied"


def test_unknown_action_type_is_refused(client):
    res = client.post("/api/sync/push", json={"actions": [act("user.delete", uid())]})
    assert res.status_code == 422


def test_push_has_limits(client, groceries):
    too_many = [act("entry.create", uid(), list_uid=groceries, name="x") for _ in range(201)]
    assert client.post("/api/sync/push", json={"actions": too_many}).status_code == 422
    res = client.post("/api/sync/push", data="x" * (257 * 1024), content_type="application/json")
    assert res.status_code == 413


def test_sync_needs_sign_in(anon):
    assert anon.get("/api/sync/pull").status_code == 401
    assert anon.post("/api/sync/push", json={"actions": []}).status_code == 401


# Stock


@pytest.fixture()
def stocked(client, fridge, milk):
    client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"], "quantity": 3})
    data = pull(client)
    return {
        "stock": data["changes"]["stock"][0]["uid"],
        "product": data["changes"]["products"][0]["uid"],
        "place": data["changes"]["places"][0]["uid"],
    }


def quantity(client, stock_uid):
    rows = [x for x in pull(client)["changes"]["stock"] if x["uid"] == stock_uid]
    return rows[0]["quantity"] if rows else None


def test_two_people_using_stock_add_up(client, stocked):
    push(client, act("stock.use", stocked["stock"], amount=1))
    push(client, act("stock.use", stocked["stock"], amount=1))
    assert quantity(client, stocked["stock"]) == 1


def test_last_one_used_goes_on_the_list_with_the_phone_uid(client, stocked, groceries):
    e = uid()
    results = push(client, act("stock.use", stocked["stock"], amount=5, entry_uid=e))
    assert results[0]["status"] == "applied" and results[0]["left"] == 0 and results[0]["entry_uid"] == e
    assert quantity(client, stocked["stock"]) == 0  # used up, but still in its place
    assert entry(client, e)["reason"] == "used_up"
    # The other phone also used the last one: nothing left to take, no second entry.
    again = push(client, act("stock.use", stocked["stock"], amount=1, entry_uid=uid()))
    assert again[0]["left"] == 0 and again[0]["entry_uid"] is None
    assert [x["name"] for x in pull(client)["changes"]["entries"]].count("Milch") == 1


def test_removing_a_batch_offline(client, stocked):
    assert push(client, act("stock.delete", stocked["stock"]))[0]["status"] == "applied"
    assert quantity(client, stocked["stock"]) is None
    # The other phone removed it too: nothing to do.
    assert push(client, act("stock.delete", stocked["stock"]))[0]["status"] == "applied"


def test_adding_the_same_batch_offline_tops_it_up(client, stocked):
    add = act("stock.add", uid(), product_uid=stocked["product"], place_uid=stocked["place"], quantity=2)
    results = push(client, add)
    assert results[0]["status"] == "merged" and results[0]["into"] == stocked["stock"]
    assert quantity(client, stocked["stock"]) == 5


def test_new_place_product_and_batch_offline(client):
    box, oats, batch = uid(), uid(), uid()
    results = push(
        client,
        act("place.create", box, name="Pantry box", kind="box"),
        act("product.create", oats, name="Oats", category="Breakfast"),
        act("stock.add", batch, product_uid=oats, place_uid=box, quantity=2, expires_on="2027-03-01"),
        act("stock.use", batch, amount=1),
    )
    assert [r["status"] for r in results] == ["applied"] * 4
    row = next(x for x in pull(client)["changes"]["stock"] if x["uid"] == batch)
    assert row["product_uid"] == oats and row["place_uid"] == box and row["quantity"] == 1


def test_known_barcode_merges_into_the_product(client, milk):
    results = push(client, act("product.create", uid(), name="Milch", barcode="7610000000000"))
    assert results[0]["status"] == "merged"


def test_box_label_must_be_free(client):
    push(client, act("place.create", uid(), name="Box A", kind="box", label_code="FDX-1"))
    results = push(client, act("place.create", uid(), name="Box B", kind="box", label_code="FDX-1"))
    assert results[0]["status"] == "rejected" and results[0]["code"] == "exists"


def test_old_tombstones_are_purged_and_old_phones_reload(app, client, groceries):
    from datetime import UTC, datetime, timedelta

    from fooddex import sync

    e = uid()
    push(client, act("entry.create", e, list_uid=groceries, name="Jam"))
    old = pull(client)["cursor"]
    push(client, act("entry.delete", e))
    with app.extensions["fooddex_db"].session(1) as s:
        sync.purge(s, today=datetime.now(UTC) + timedelta(days=sync.KEEP_DAYS + 1))
    assert pull(client, old)["reset"] is True


def test_place_delete_and_auto_list(client):
    box, tea, batch = uid(), uid(), uid()
    push(
        client,
        act("place.create", box, name="Tea box", kind="box"),
        act("product.create", tea, name="Tea", auto_list=False),
        act("stock.add", batch, product_uid=tea, place_uid=box, quantity=1),
    )
    used = push(client, act("stock.use", batch, amount=1, entry_uid=uid()))
    assert used[0]["entry_uid"] is None  # the product stays off the list
    assert push(client, act("place.delete", box))[0]["status"] == "applied"
    assert all(p["uid"] != box for p in pull(client)["changes"]["places"])


# Item types


def _product_uid(client, pid):
    return next(p["uid"] for p in pull(client)["changes"]["products"] if p["id"] == pid)


def test_history_and_ratings_come_with_the_pull(client, milk):
    client.put(f"/api/history/product/{milk['id']}/rating", json={"stars": 4, "note": "Creamy"})
    client.put(f"/api/history/product/{milk['id']}/never-buy", json={"never_buy": True})
    data = pull(client)["changes"]
    h = next(h for h in data["history"] if h["product_id"] == milk["id"])
    assert h["product_uid"] == _product_uid(client, milk["id"]) and h["never_buy"] is True
    assert h["never_buy_by_name"]
    r = next(r for r in data["ratings"] if r["history_uid"] == h["uid"])
    assert (r["stars"], r["note"], r["user_name"]) == (4, "Creamy", h["never_buy_by_name"])


def test_rating_and_never_buy_offline(client, milk):
    p = _product_uid(client, milk["id"])
    results = push(
        client,
        act("history.add", p),
        act("history.rate", p, stars=2, note="  sour ", user_id=999),
        act("history.never_buy", p, never_buy=True, user_id=999, user_name="Someone"),
    )
    assert [r["status"] for r in results] == ["applied"] * 3
    check = client.get(f"/api/history/product/{milk['id']}").get_json()
    # The server goes by who is signed in, not by what the phone says.
    assert check["my_rating"]["stars"] == 2 and check["my_rating"]["note"] == "sour"
    assert check["never_buy"] is True and check["never_buy_by"] != "Someone"
    push(client, act("history.rate", p, stars=None, note=None))
    assert client.get(f"/api/history/product/{milk['id']}").get_json()["my_rating"] is None
    assert len(pull(client)["changes"]["history"]) == 1


def test_older_never_buy_loses_to_a_newer_one(client, milk):
    p = _product_uid(client, milk["id"])
    push(client, stamped(at(minutes=1), "history.never_buy", p, never_buy=True))
    res = push(client, stamped(at(minutes=5), "history.never_buy", p, never_buy=False))
    assert res[0]["kept"] == ["never_buy"]
    assert client.get(f"/api/history/product/{milk['id']}").get_json()["never_buy"] is True


def test_deleting_a_rating_leaves_a_tombstone(client, milk):
    client.put(f"/api/history/product/{milk['id']}/rating", json={"stars": 4})
    since = pull(client)["cursor"]
    client.put(f"/api/history/product/{milk['id']}/rating", json={})
    assert [d["table"] for d in pull(client, since)["deleted"]] == ["ratings"]


def _row(client, table, **match):
    return next(r for r in pull(client)["changes"][table] if all(r.get(k) == v for k, v in match.items()))


def test_stores_and_aisles_offline(client, groceries):
    chain, branch, a1, a2, copy1, copy2, placed = (uid() for _ in range(7))
    results = push(
        client,
        act("chain.create", chain, name="Volg", colour="rose"),
        act("aisle.create", a1, chain_uid=chain, name="Fruit", categories=["Fruit"]),
        act("aisle.create", a2, chain_uid=chain, name="Dairy", categories=["Dairy", "Fruit"]),
        act("store.create", branch, name="Bern", chain_uid=chain),
        act("list.stores", groceries, store_uids=[branch]),
        act("store.customise", branch, aisle_uids=[copy1, copy2]),
        act("aisle.order", copy2, aisle_uids=[copy2, copy1]),
        act("aisle.update", copy1, name="Fruit and veg"),
        act("placement.set", placed, store_uid=branch, item="Rivella  Red", aisle_name="Dairy"),
        act("chain.update", chain, kind="convenience"),
        act("store.update", branch, address="Bahnhofplatz 1"),
    )
    assert [r["status"] for r in results] == ["applied"] * 11, results
    # A category sits in one aisle per chain.
    assert _row(client, "aisles", uid=a1)["categories"] == []
    store = client.get(f"/api/stores/{_row(client, 'stores', uid=branch)['id']}").get_json()
    assert [a["name"] for a in store["aisles"]] == ["Dairy", "Fruit and veg"]
    assert [p["item"] for p in store["placements"]] == ["rivella red"]
    assert store["address"] == "Bahnhofplatz 1"
    assert _row(client, "lists", uid=groceries)["store_uids"] == [branch]
    # The same item placed again from another phone moves the one there is.
    again = push(client, act("placement.set", uid(), store_uid=branch, item="rivella red", aisle_name="Fruit and veg"))
    assert again[0]["status"] == "merged" and again[0]["into"] == placed
    # Back to the chain's aisles, then gone.
    push(client, act("store.inherit", branch))
    assert client.get(f"/api/stores/{store['id']}").get_json()["aisles_from"] == "chain"
    results = push(client, act("store.delete", branch), act("chain.delete", chain), act("chain.delete", chain))
    assert [r["status"] for r in results] == ["applied"] * 3
    assert not [c for c in pull(client)["changes"]["chains"] if c["uid"] == chain]


def test_aisle_tags_offline(client):
    chain, a1, a2 = uid(), uid(), uid()
    push(
        client,
        act("chain.create", chain, name="Aldi"),
        act("aisle.create", a1, chain_uid=chain, name="Drinks", tags=["Rivella"]),
        act("aisle.create", a2, chain_uid=chain, name="Snacks"),
        act("aisle.update", a2, tags=["rivella", "Chips"]),
    )
    assert _row(client, "aisles", uid=a1)["tags"] == []
    assert _row(client, "aisles", uid=a2)["tags"] == ["rivella", "Chips"]


def test_a_branch_using_its_chains_aisles_takes_no_own_aisle(client):
    chain, branch = uid(), uid()
    push(client, act("chain.create", chain, name="Spar"), act("store.create", branch, name="Thun", chain_uid=chain))
    res = push(client, act("aisle.create", uid(), store_uid=branch, name="Bakery"))
    assert res[0]["status"] == "rejected" and res[0]["code"] == "inherits"


def test_two_phones_adding_the_same_chain_and_brand_get_one(client):
    a, b, c, d = uid(), uid(), uid(), uid()
    results = push(
        client,
        act("chain.create", a, name="Landi"),
        act("chain.create", b, name="landi"),
        act("brand.create", c, name="Farmer"),
        act("brand.create", d, name="FARMER"),
    )
    assert results[1] == results[1] | {"status": "merged", "into": a}
    assert results[3] == results[3] | {"status": "merged", "into": c}


def test_brand_sold_only_at_some_chains_offline(client):
    chain, brand = uid(), uid()
    push(client, act("chain.create", chain, name="Otto's"), act("brand.create", brand, name="Prix Garantie"))
    push(client, act("brand.update", brand, name="Prix Garantie!", chain_uids=[chain]))
    b = next(x for x in client.get("/api/brands").get_json() if x["name"] == "Prix Garantie!")
    assert b["chain_ids"] == [_row(client, "chains", uid=chain)["id"]]
    push(client, act("brand.update", brand, chain_uids=[]))
    assert next(x for x in client.get("/api/brands").get_json() if x["id"] == b["id"])["chain_ids"] == []
    push(client, act("brand.delete", brand))
    assert all(x["id"] != b["id"] for x in client.get("/api/brands").get_json())


def test_prices_offline(client, milk):
    p = _product_uid(client, milk["id"])
    chain, branch, price = uid(), uid(), uid()
    push(client, act("chain.create", chain, name="Coop"), act("store.create", branch, name="Bern", chain_uid=chain))
    results = push(
        client,
        act("price.add", price, product_uid=p, store_uid=branch, amount_cents=195, seen_on="2026-12-01", discounted=1),
        act("price.add", price, product_uid=p, amount_cents=999),
    )
    assert [r["status"] for r in results] == ["applied", "applied"]
    row = _row(client, "prices", uid=price)
    # A branch's price is its chain's too.
    assert (row["product_uid"], row["store_uid"], row["chain_uid"]) == (p, branch, chain)
    assert (row["amount_cents"], row["seen_on"], row["discounted"]) == (195, "2026-12-01", True)
    prices = client.get(f"/api/products/{milk['id']}/prices?refresh=0").get_json()
    assert [x["amount_cents"] for x in prices["prices"]] == [195]
    push(client, act("price.delete", price), act("price.delete", price))
    assert client.get(f"/api/products/{milk['id']}/prices?refresh=0").get_json()["prices"] == []


def test_reminders_offline(client, milk):
    """The phones work reminders out themselves (#260): dismissals and switches come as actions."""
    key = f"out:product:{_product_uid(client, milk['id'])}"
    a, b, mine = uid(), uid(), uid()
    results = push(
        client,
        act("reminder.dismiss", a, key=key, kind="out", title="Milk", user_id=99),
        act("reminder.dismiss", b, key=key, kind="out", title="Milk"),
    )
    # Two phones putting the same one away: one row, the member's (never the user_id the phone sent).
    assert results[0]["status"] == "applied"
    assert results[1] == results[1] | {"status": "merged", "into": a}
    row = _row(client, "reminders", uid=a)
    assert row["key"] == key and row["dismissed_at"] and row["user_id"] != 99

    results = push(
        client,
        act("reminder.settings", mine, kinds=["out", "expired"], quiet_from="22:00", quiet_until="07:00"),
        act("reminder.settings", uid(), digest_at="7 Uhr"),
    )
    # Each member has one settings row: the phone's own is folded into it.
    assert results[0]["status"] == "merged"
    assert results[1]["status"] == "rejected"
    cfg = client.get("/api/reminders/settings").get_json()
    assert (cfg["kinds"], cfg["quiet_from"], cfg["quiet_until"]) == (["expired", "out"], "22:00", "07:00")
    rows = pull(client)["changes"]["reminder_settings"]
    assert [(r["uid"], r["kinds"]) for r in rows] == [(results[0]["into"], ["expired", "out"])]


def test_types_come_with_the_pull(client):
    types = pull(client)["changes"]["types"]
    milk = next(t for t in types if t["key"] == "milk")
    assert milk["name_de"] == "Milch" and "preferred_product_uid" in milk and "list_uid" in milk


def test_two_phones_adding_the_same_type_get_one(client):
    a, b = uid(), uid()
    results = push(client, act("type.create", a, name_de="Hauslimo"), act("type.create", b, name_de="hauslimo"))
    assert results[0]["status"] == "applied"
    assert results[1] == results[1] | {"status": "merged", "into": a}


def test_offline_product_in_an_offline_type(client, groceries):
    t, p = uid(), uid()
    results = push(
        client,
        act("type.create", t, name_de="Hauslimo", category="Drinks"),
        act("product.create", p, name="Rivella rot 1.5 l", type_uid=t, labels=["en:swiss-made"]),
        act("type.update", t, preferred_product_uid=p, min_stock=2),
    )
    assert [r["status"] for r in results] == ["applied"] * 3
    data = pull(client)["changes"]
    product = next(x for x in data["products"] if x["uid"] == p)
    assert product["type_uid"] == t and product["auto_list"] is False and product["labels"] == ["en:swiss-made"]
    assert next(x for x in data["types"] if x["uid"] == t)["preferred_product_uid"] == p


def test_item_tags_offline(client):
    t = uid()
    results = push(
        client,
        act("type.create", t, name_de="Raclette-Pfännchen", tags=["Raclette"]),
        act("type.update", t, tags=["Raclette", "raclette", "Winter"]),
    )
    assert [r["status"] for r in results] == ["applied"] * 2
    assert next(x for x in pull(client)["changes"]["types"] if x["uid"] == t)["tags"] == ["Raclette", "Winter"]


def test_item_names_offline(client):
    t = uid()
    results = push(
        client,
        act("type.create", t, name_de="Znünibrot", own_aliases=["Pausenbrot"]),
        act("type.update", t, own_aliases=["Pausenbrot", "pausenbrot", "Zvieribrot"]),
    )
    assert [r["status"] for r in results] == ["applied"] * 2
    row = next(x for x in pull(client)["changes"]["types"] if x["uid"] == t)
    assert row["own_aliases"] == ["Pausenbrot", "Zvieribrot"]


def test_typed_entries_merge_by_type(client, groceries):
    a, b = uid(), uid()
    results = push(
        client,
        act("entry.create", a, list_uid=groceries, name="Milch"),
        act("entry.create", b, list_uid=groceries, name="Milk", note="2 l"),
    )
    assert results[1]["status"] == "merged" and results[1]["into"] == a
    e = entry(client, a)
    assert e["type_uid"] is not None and e["note"] == "2 l" and e["category"] == "Dairy"


def test_entry_product_set_and_cleared_offline(client, groceries, milk):
    e = uid()
    push(client, act("entry.create", e, list_uid=groceries, name="Milch"))
    push(client, act("entry.update", e, product_uid=pull(client)["changes"]["products"][0]["uid"]))
    assert entry(client, e)["product_id"] == milk["id"]
    push(client, act("entry.update", e, product_uid=None))
    assert entry(client, e)["product_id"] is None


def test_hiding_a_starter_type_offline(client):
    milk = next(t for t in pull(client)["changes"]["types"] if t["key"] == "milk")
    assert push(client, act("type.delete", milk["uid"]))[0]["status"] == "applied"
    assert next(t for t in pull(client)["changes"]["types"] if t["key"] == "milk")["hidden"] is True


def test_offline_typed_unknown_name_becomes_an_own_item(client, groceries):
    e = uid()
    push(client, act("entry.create", e, list_uid=groceries, name="Hauslimo", form="chilled", labels=["en:vegan"]))
    row = entry(client, e)
    t = next(x for x in pull(client)["changes"]["types"] if x["uid"] == row["type_uid"])
    assert t["name_de"] == "Hauslimo" and t["key"] is None
    assert row["form"] == "chilled" and row["labels"] == ["en:vegan"]


# Live updates


def test_wait_answers_at_once_when_behind(client, groceries):
    cursor = pull(client)["cursor"]
    res = client.get(f"/api/sync/wait?since={cursor - 1}&wait=5").get_json()
    assert res == {"cursor": cursor, "changed": True}


def test_wait_times_out_without_changes(client, groceries):
    cursor = pull(client)["cursor"]
    res = client.get(f"/api/sync/wait?since={cursor}&wait=0.1").get_json()
    assert res == {"cursor": cursor, "changed": False}


def test_a_change_wakes_the_waiting_app(app, client, groceries):
    import threading
    import time

    cursor = pull(client)["cursor"]
    other = app.test_client()
    other.environ_base["HTTP_X_FOODDEX"] = "1"
    other.set_cookie(**_cookie(client))
    answer = {}

    def wait():
        answer["res"] = other.get(f"/api/sync/wait?since={cursor}&wait=10").get_json()
        answer["at"] = time.monotonic()

    t = threading.Thread(target=wait)
    t.start()
    time.sleep(0.3)
    sent = time.monotonic()
    push(client, act("entry.create", uid(), list_uid=groceries, name="Pears"))
    t.join(5)
    assert answer["res"]["changed"] is True and answer["res"]["cursor"] > cursor
    assert answer["at"] - sent < 1


def test_too_many_waiting_apps_are_told_to_come_back(client, monkeypatch):
    from fooddex import live

    monkeypatch.setattr(live.changes, "waiting", live.MAX_WAITING)
    res = client.get("/api/sync/wait?since=0&wait=1")
    assert res.status_code == 503 and res.get_json()["error"]["code"] == "busy"


def test_wait_needs_sign_in(anon):
    assert anon.get("/api/sync/wait?since=0").status_code == 401


def _cookie(client) -> dict:
    c = next(iter(client._cookies.values()))
    return {"key": c.key, "value": c.value, "domain": c.domain}


def test_fill_level_offline_restocks(client, groceries, stocked):
    """A fill level set offline below the item's level puts it on the list on the server too (#92)."""
    push(client, act("product.update", stocked["product"], min_fill=20, auto_list=True))
    push(client, act("stock.update", stocked["stock"], fill_percent=10))
    assert not [e for e in pull(client)["changes"]["entries"] if not e["done"]]  # 2 full ones left
    push(client, act("stock.use", stocked["stock"], amount=2))
    push(client, act("stock.update", stocked["stock"], fill_percent=10))
    assert [e["reason"] for e in pull(client)["changes"]["entries"] if not e["done"]] == ["restock"]


def test_fill_level_and_size_sync_offline(client, stocked):
    results = push(client, act("stock.update", stocked["stock"], fill_percent=10, package_amount=1, package_unit="l"))
    assert results[0]["status"] == "applied"
    row = next(x for x in pull(client)["changes"]["stock"] if x["uid"] == stocked["stock"])
    assert (row["fill_percent"], row["package_amount"], row["package_unit"]) == (10, 1, "l")
    # A new batch added offline can come with its fill level.
    new = uid()
    add = act(
        "stock.add",
        new,
        product_uid=stocked["product"],
        place_uid=stocked["place"],
        package_amount=5,
        package_unit="dl",
        fill_percent=50,
    )
    assert push(client, add)[0]["status"] == "applied"
    row = next(x for x in pull(client)["changes"]["stock"] if x["uid"] == new)
    assert (row["fill_percent"], row["package_amount"], row["package_unit"]) == (50, 5, "dl")


def test_merging_open_packages_offline(client, stocked):
    other = uid()
    add = act(
        "stock.add",
        other,
        product_uid=stocked["product"],
        place_uid=stocked["place"],
        expires_on="2030-01-01",
        fill_percent=20,
    )
    push(client, add, act("stock.update", stocked["stock"], fill_percent=50))
    results = push(client, act("stock.merge", stocked["stock"], from_uid=other, entry_uid=uid()))
    assert results[0]["status"] == "applied"
    rows = {x["uid"]: x for x in pull(client)["changes"]["stock"]}
    assert rows[stocked["stock"]]["fill_percent"] == 70
    assert other not in rows
