from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from fooddex import jobs, repeats
from tests.test_sync import act, pull, push, uid

ZURICH = ZoneInfo("Europe/Zurich")


def today():
    return datetime.now(ZURICH).date()


def entries(client):
    lid = client.get("/api/lists").get_json()[0]["id"]
    groups = client.get(f"/api/lists/{lid}").get_json()["groups"]
    return [(e["name"], e["reason"]) for g in groups for e in g["entries"] if not e["done"]]


def make(client, de, en):
    return client.post("/api/types", json={"name_de": de, "name_en": en}).get_json()


def next_of(client, t):
    return client.get(f"/api/types/{t['id']}").get_json()["repeat_next"]


def run_job(app):
    db = app.extensions["fooddex_db"]
    return jobs.run_due(db, ZURICH, datetime.now(UTC), {"repeats": jobs.JOBS["repeats"]})


def test_periods():
    assert repeats.add_period(date(2026, 12, 4), 1, "week") == date(2026, 12, 11)
    assert repeats.add_period(date(2026, 12, 4), 3, "day") == date(2026, 12, 7)
    assert repeats.add_period(date(2026, 11, 30), 3, "month") == date(2027, 2, 28)
    assert repeats.add_period(date(2027, 1, 31), 1, "month") == date(2027, 2, 28)
    # From the start each time: 31 January, then the end of February, then 31 March.
    assert repeats.next_after(date(2027, 1, 31), 1, "month", date(2027, 3, 1)) == date(2027, 3, 31)
    # Missed days catch up once: the next date is after today.
    assert repeats.next_after(date(2026, 12, 4), 1, "week", date(2026, 12, 20)) == date(2026, 12, 25)


def test_a_repeating_item_goes_on_its_list_on_the_day(app, client):
    t = client.post("/api/types", json={"name_de": "Freitagszopf", "name_en": "Friday plait"}).get_json()
    got = client.patch(
        f"/api/types/{t['id']}", json={"repeat_every": 1, "repeat_unit": "week", "repeat_next": today().isoformat()}
    ).get_json()
    assert (got["repeat_every"], got["repeat_unit"], got["repeat_next"]) == (1, "week", today().isoformat())

    assert run_job(app) == ["repeats"]
    assert entries(client) == [("Freitagszopf", "repeat")]
    after = client.get(f"/api/types/{t['id']}").get_json()
    assert after["repeat_next"] == (today() + timedelta(days=7)).isoformat()


def test_not_twice_not_before_the_day_and_off_is_off(app, client):
    bread = make(client, "Freitagszopf", "Friday plait")
    filt = make(client, "Filterkartusche K2", "Filter cartridge K2")
    tabs = make(client, "Spültabs Eco", "Eco dish tabs")
    lid = client.get("/api/lists").get_json()[0]["id"]
    client.post(f"/api/lists/{lid}/entries", json={"name": "Freitagszopf", "type_id": bread["id"]})  # listed
    client.patch(f"/api/types/{bread['id']}", json={"repeat_every": 1, "repeat_next": today().isoformat()})
    later = (today() + timedelta(days=3)).isoformat()
    client.patch(f"/api/types/{filt['id']}", json={"repeat_every": 2, "repeat_unit": "month", "repeat_next": later})
    client.patch(f"/api/types/{tabs['id']}", json={"repeat_every": 0, "repeat_next": today().isoformat()})

    run_job(app)
    assert entries(client) == [("Freitagszopf", "manual")]
    # Still moved on, so it comes back next week rather than every morning.
    assert next_of(client, bread) == (today() + timedelta(days=7)).isoformat()
    assert next_of(client, filt) == later


def test_a_bad_repeat_is_refused(client):
    t = client.post("/api/types", json={"name_de": "Freitagszopf", "name_en": "Friday plait"}).get_json()
    assert client.patch(f"/api/types/{t['id']}", json={"repeat_unit": "year"}).status_code == 422
    assert client.patch(f"/api/types/{t['id']}", json={"repeat_every": 13}).status_code == 422


def test_a_phone_sets_a_repeat_offline(client):
    t = uid()
    results = push(
        client,
        act("type.create", t, name_de="Zahnbürstenköpfe Z", name_en="Toothbrush heads Z"),
        act("type.update", t, repeat_every=3, repeat_unit="month", repeat_next="2027-02-28"),
    )
    assert [r["status"] for r in results] == ["applied"] * 2
    row = next(x for x in pull(client)["changes"]["types"] if x["uid"] == t)
    assert (row["repeat_every"], row["repeat_unit"], row["repeat_next"]) == (3, "month", "2027-02-28")
