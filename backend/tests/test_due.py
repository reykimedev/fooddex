"""Due score (#56): what to use first. Same numbers as packages/core/src/due.test.ts."""

from datetime import date, timedelta

from fooddex import due
from fooddex.models import Product, StockItem

TODAY = date(2026, 11, 30)


def batch(days: int | None, **extra) -> StockItem:
    expires = TODAY + timedelta(days=days) if days is not None else None
    product = Product(name="Sample")  # no opened rule: an opened batch counts by its date
    return StockItem(id=1, product=product, quantity=extra.pop("quantity", 1), expires_on=expires, **extra)


def test_score_by_days_left():
    assert due.score(batch(0), TODAY) == 100
    assert due.score(batch(-3), TODAY) == 100
    assert due.score(batch(1), TODAY) == 80
    assert due.score(batch(7), TODAY) == 21
    assert due.score(batch(None), TODAY) == 0


def test_opened_almost_empty_and_amount_move_it_up():
    assert due.score(batch(3, opened_on=TODAY - timedelta(days=2)), TODAY) == 61
    assert due.score(batch(None, opened_on=TODAY, fill_percent=20), TODAY) == 15
    assert due.score(batch(2, quantity=9), TODAY) == 64 + 8


def test_overview_ranks_opened_before_closed_on_the_same_day(client, fridge):
    soon = (date.today() + timedelta(days=2)).isoformat()
    names = []
    for name in ("Zorbo cheese", "Zorbo yoghurt"):
        p = client.post("/api/products", json={"name": name, "type_id": None}).get_json()
        item = client.post(
            "/api/stock", json={"product_id": p["id"], "place_id": fridge["id"], "expires_on": soon}
        ).get_json()
        names.append(name)
        if name == "Zorbo yoghurt":
            client.patch(f"/api/stock/{item['id']}", json={"opened_on": date.today().isoformat()})
    order = [i["product_name"] for i in client.get("/api/overview").get_json()["use_soon"]]
    assert order == ["Zorbo yoghurt", "Zorbo cheese"]
