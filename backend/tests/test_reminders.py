from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from fooddex import jobs, reminders
from fooddex.models import Reminder, User

ZURICH = ZoneInfo("Europe/Zurich")


def today():
    return datetime.now(ZURICH).date()


def at(day: int, hour: int, minute: int = 0) -> datetime:
    """A Zurich wall-clock time in December 2026, as UTC."""
    return datetime(2026, 12, day, hour, minute, tzinfo=ZURICH).astimezone(UTC)


def kinds(client):
    return [(r["kind"], r["title"]) for r in client.get("/api/reminders").get_json()["reminders"]]


def test_out_low_expiring_expired_and_checks(client, fridge, milk):
    soon = (today() + timedelta(days=1)).isoformat()
    gone = (today() - timedelta(days=2)).isoformat()
    later = (today() + timedelta(days=30)).isoformat()
    client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"], "expires_on": soon})
    client.post("/api/stock", json={"product_id": milk["id"], "place_id": fridge["id"], "expires_on": later})
    yog = client.post("/api/products", json={"name": "Yoghurt"}).get_json()
    client.post("/api/stock", json={"product_id": yog["id"], "place_id": fridge["id"], "expires_on": gone})
    bull = client.post("/api/products", json={"name": "Red Bull"}).get_json()
    can = client.post("/api/stock", json={"product_id": bull["id"], "place_id": fridge["id"]}).get_json()
    client.post(f"/api/stock/{can['id']}/use", json={})
    client.patch(f"/api/products/{milk['id']}", json={"min_stock": 2})
    client.patch(f"/api/places/{fridge['id']}", json={"check_every_days": 7})

    got = kinds(client)
    assert got == [
        ("expired", "Yoghurt"),
        ("expiring", "Milk 1 l"),
        ("out", "Red Bull"),
        ("low", "Milk 1 l"),
        ("check", "Fridge"),
    ]
    out = next(r for r in client.get("/api/reminders").get_json()["reminders"] if r["kind"] == "out")
    assert out["detail"]["product_id"] == bull["id"]
    assert out["detail"]["on_list"] is True  # using the last one put it on the list


def test_expiring_ones_come_by_what_to_use_first(client, fridge):
    """Same day: an opened one is mentioned before a closed one (fooddex.due, #56)."""
    soon = (today() + timedelta(days=2)).isoformat()
    for name in ("Zorbo cheese", "Zorbo yoghurt"):
        p = client.post("/api/products", json={"name": name, "type_id": None}).get_json()
        b = client.post(
            "/api/stock", json={"product_id": p["id"], "place_id": fridge["id"], "expires_on": soon}
        ).get_json()
        if name == "Zorbo yoghurt":
            client.patch(f"/api/stock/{b['id']}", json={"opened_on": today().isoformat()})
    assert [t for k, t in kinds(client) if k == "expiring"] == ["Zorbo yoghurt", "Zorbo cheese"]


def test_a_reminder_goes_when_its_reason_does_and_comes_back(client, fridge):
    bull = client.post("/api/products", json={"name": "Red Bull"}).get_json()
    can = client.post("/api/stock", json={"product_id": bull["id"], "place_id": fridge["id"]}).get_json()
    client.post(f"/api/stock/{can['id']}/use", json={})
    assert kinds(client) == [("out", "Red Bull")]
    first = client.post("/api/reminders/notify").get_json()["reminders"]
    assert [r["title"] for r in first] == ["Red Bull"]
    assert client.post("/api/reminders/notify").get_json()["reminders"] == []  # shown once

    client.post("/api/stock", json={"product_id": bull["id"], "place_id": fridge["id"]})
    assert kinds(client) == []
    can = client.get("/api/stock").get_json()[0]
    client.post(f"/api/stock/{can['id']}/use", json={"amount": can["quantity"]})
    assert kinds(client) == [("out", "Red Bull")]
    assert [r["title"] for r in client.post("/api/reminders/notify").get_json()["reminders"]] == ["Red Bull"]


def test_an_item_rule_counts_every_product(client, fridge):
    t = client.post("/api/types", json={"name_de": "Hausmilch", "name_en": "House milk", "min_stock": 1}).get_json()
    uht = client.post("/api/products", json={"name": "UHT milk", "type_id": t["id"]}).get_json()
    whole = client.post("/api/products", json={"name": "Whole milk", "type_id": t["id"]}).get_json()
    a = client.post("/api/stock", json={"product_id": uht["id"], "place_id": fridge["id"]}).get_json()
    client.post("/api/stock", json={"product_id": whole["id"], "place_id": fridge["id"]})
    client.post(f"/api/stock/{a['id']}/use", json={})
    assert kinds(client) == [("low", "Hausmilch")]  # one whole milk left; no "out of UHT milk"
    r = client.get("/api/reminders").get_json()["reminders"][0]
    assert r["detail"]["name_en"] == "House milk" and r["detail"]["type_id"] == t["id"]


def test_switches_dismiss_and_settings(client, fridge):
    bull = client.post("/api/products", json={"name": "Red Bull"}).get_json()
    can = client.post("/api/stock", json={"product_id": bull["id"], "place_id": fridge["id"]}).get_json()
    client.post(f"/api/stock/{can['id']}/use", json={})
    client.patch(f"/api/places/{fridge['id']}", json={"check_every_days": 7})
    r = client.put("/api/reminders/settings", json={"kinds": ["check"], "quiet_from": "22:00", "quiet_until": "07:00"})
    assert r.status_code == 200
    assert r.get_json() == {
        "kinds": ["check"],
        "expiring_days": 2,
        "quiet_from": "22:00",
        "quiet_until": "07:00",
        "digest_at": None,
    }
    assert kinds(client) == [("check", "Fridge")]
    rid = client.get("/api/reminders").get_json()["reminders"][0]["id"]
    assert client.post(f"/api/reminders/{rid}/dismiss").status_code == 204
    assert kinds(client) == []
    assert client.put("/api/reminders/settings", json={"digest_at": "8:00"}).status_code == 422
    assert client.post("/api/reminders/999/dismiss").status_code == 404


def test_quiet_hours_and_daily_digest(app, client, fridge):
    db = app.extensions["fooddex_db"]
    bull = client.post("/api/products", json={"name": "Red Bull"}).get_json()
    can = client.post("/api/stock", json={"product_id": bull["id"], "place_id": fridge["id"]}).get_json()
    client.post(f"/api/stock/{can['id']}/use", json={})
    with db.session(1) as s:
        me = s.query(User).one().id
        cfg = reminders.settings_of(s, me)
        cfg.quiet_from, cfg.quiet_until = "22:00", "07:00"
    with db.session(1) as s:
        assert reminders.notify(s, me, at(1, 23), ZURICH)["reminders"] == []  # quiet: it waits
    with db.session(1) as s:
        assert [r["title"] for r in reminders.notify(s, me, at(2, 7, 5), ZURICH)["reminders"]] == ["Red Bull"]

    with db.session(1) as s:
        cfg = reminders.settings_of(s, me)
        cfg.digest_at, cfg.last_digest_at = "08:00", at(2, 7, 30)
    with db.session(1) as s:
        assert reminders.notify(s, me, at(2, 7, 50), ZURICH) == {"reminders": [], "digest": None}
    with db.session(1) as s:
        d = reminders.notify(s, me, at(2, 8, 1), ZURICH)["digest"]
        assert d["total"] == 1 and d["counts"]["out"] == 1 and d["top"][0]["title"] == "Red Bull"
    with db.session(1) as s:
        assert reminders.notify(s, me, at(2, 12), ZURICH)["digest"] is None  # once a day
    with db.session(1) as s:
        assert reminders.notify(s, me, at(3, 8, 0), ZURICH)["digest"] is not None


def test_quiet_rules():
    cfg = reminders.ReminderSettings(quiet_from="22:00", quiet_until="07:00")
    assert reminders.quiet(cfg, at(1, 23), ZURICH)
    assert reminders.quiet(cfg, at(1, 6, 59), ZURICH)
    assert not reminders.quiet(cfg, at(1, 7), ZURICH)
    day = reminders.ReminderSettings(quiet_from="12:00", quiet_until="14:00")
    assert reminders.quiet(day, at(1, 13), ZURICH) and not reminders.quiet(day, at(1, 15), ZURICH)


def test_the_job_keeps_everyones_reminders(app, client, fridge):
    db = app.extensions["fooddex_db"]
    bull = client.post("/api/products", json={"name": "Red Bull"}).get_json()
    can = client.post("/api/stock", json={"product_id": bull["id"], "place_id": fridge["id"]}).get_json()
    client.post(f"/api/stock/{can['id']}/use", json={})
    now = datetime.now(UTC)
    assert jobs.run_due(db, ZURICH, now, {"reminders": jobs.JOBS["reminders"]}) == ["reminders"]
    with db.session(1) as s:
        row = s.query(Reminder).one()
        assert (row.kind, row.title, row.resolved_at) == ("out", "Red Bull", None)
        row.resolved_at = now - timedelta(days=40)
    client.post("/api/stock", json={"product_id": bull["id"], "place_id": fridge["id"]})
    jobs.run_due(db, ZURICH, now + timedelta(minutes=15), {"reminders": jobs.JOBS["reminders"]})
    with db.session(1) as s:
        assert s.query(Reminder).count() == 0  # resolved long ago: gone
