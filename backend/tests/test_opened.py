"""Opened-on countdown (#48): an opened package keeps for the days its rule says."""

from datetime import date, timedelta

import pytest

from fooddex.opened import days_from_text
from tests.test_types import stock, type_named


@pytest.mark.parametrize(
    ("text", "days"),
    [
        ("Nach dem Öffnen im Kühlschrank aufbewahren und innerhalb von 3 Tagen verbrauchen.", 3),
        ("Once opened, keep refrigerated and consume within 2-3 days.", 3),
        ("After opening store in the fridge and use within 6 weeks", 42),
        ("Après ouverture, à conserver au frais et à consommer sous 4 jours.", 4),
        ("Nach Anbruch 2 Monate haltbar", 60),
        ("Kühl und trocken lagern.", None),
        (None, None),
    ],
)
def test_days_from_the_storage_text(text, days):
    assert days_from_text(text) == days


def _patch(client, item, **fields):
    return client.patch(f"/api/stock/{item['id']}", json=fields).get_json()


def test_opening_starts_the_countdown_from_the_item_rule(client, fridge):
    milk = type_named(client, "Milk")
    client.patch(f"/api/types/{milk['id']}", json={"opened_days": 3})
    whole = client.post("/api/products", json={"name": "Whole milk 1 l", "type_id": milk["id"]}).get_json()
    later = (date.today() + timedelta(days=30)).isoformat()
    item = client.post(
        "/api/stock", json={"product_id": whole["id"], "place_id": fridge["id"], "expires_on": later}
    ).get_json()
    assert item["days_left"] == 30 and item["opened_use_by"] is None
    # Setting a fill level opens it today; the countdown wins over the far best-before date.
    item = _patch(client, item, fill_percent=80)
    assert item["opened_on"] == date.today().isoformat()
    assert item["opened_use_by"] == (date.today() + timedelta(days=3)).isoformat() and item["days_left"] == 3
    # It is on Use soon now (3 days by default).
    soon = client.get("/api/overview").get_json()["use_soon"]
    assert [i["id"] for i in soon] == [item["id"]]
    # The product's own rule wins over the item's; clearing opened-on stops the countdown.
    client.patch(f"/api/products/{whole['id']}", json={"opened_days": 2})
    assert client.get(f"/api/stock?product_id={whole['id']}").get_json()[0]["days_left"] == 2
    item = _patch(client, item, opened_on=None)
    assert item["opened_use_by"] is None and item["days_left"] == 30


def test_opened_by_date_and_the_storage_text_rule(client, fridge):
    jar = client.post(
        "/api/products", json={"name": "Pesto", "storage": "Nach dem Öffnen innerhalb von 5 Tagen verbrauchen."}
    ).get_json()
    assert jar["opened_days"] is None and jar["opened_days_suggested"] == 5
    item = stock(client, jar, fridge)
    three_days_ago = (date.today() - timedelta(days=3)).isoformat()
    item = _patch(client, item, opened_on=three_days_ago)
    assert item["days_left"] == 2 and item["opened_on"] == three_days_ago
    assert client.patch(f"/api/products/{jar['id']}", json={"opened_days": 0}).status_code == 422
