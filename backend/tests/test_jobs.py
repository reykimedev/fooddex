from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fooddex import jobs
from fooddex.models import AuthSession, JobRun, User

ZURICH = ZoneInfo("Europe/Zurich")


def at(day: int, hour: int, minute: int = 0) -> datetime:
    """A Zurich wall-clock time in November 2026, as UTC."""
    return datetime(2026, 11, day, hour, minute, tzinfo=ZURICH).astimezone(UTC)


def test_due_rules():
    daily = jobs.Job("x", lambda s, n: None, daily_at=time(3, 0))
    assert jobs.is_due(daily, None, at(30, 1), ZURICH)
    assert not jobs.is_due(daily, at(30, 3, 5), at(30, 23), ZURICH)  # ran today after 3:00
    assert not jobs.is_due(daily, at(29, 3, 5), at(30, 2), ZURICH)  # today's slot isn't there yet
    assert jobs.is_due(daily, at(29, 3, 5), at(30, 3, 1), ZURICH)
    every = jobs.Job("y", lambda s, n: None, every=timedelta(hours=1))
    assert not jobs.is_due(every, at(30, 3), at(30, 3, 59), ZURICH)
    assert jobs.is_due(every, at(30, 3), at(30, 4), ZURICH)


def test_runs_once_and_catches_up_once(app):
    db = app.extensions["fooddex_db"]
    calls = []
    registry = {"count": jobs.Job("count", lambda s, n: calls.append(n), daily_at=time(3, 0))}
    assert jobs.run_due(db, ZURICH, at(20, 4), registry) == ["count"]
    assert jobs.run_due(db, ZURICH, at(20, 5), registry) == []  # done for today
    # The server was down for ten days: one run catches up, not ten.
    assert jobs.run_due(db, ZURICH, at(30, 4), registry) == ["count"]
    assert jobs.run_due(db, ZURICH, at(30, 5), registry) == []
    assert len(calls) == 2


def test_a_held_lease_keeps_a_second_runner_out(app):
    db = app.extensions["fooddex_db"]
    calls = []
    registry = {"count": jobs.Job("count", lambda s, n: calls.append(n), every=timedelta(minutes=5))}
    now = at(30, 4)
    assert jobs._take(db, "count", now)  # another server process is running it right now
    assert jobs.run_due(db, ZURICH, now, registry) == []
    # Its lease ran out (that process died): the job is taken over.
    assert jobs.run_due(db, ZURICH, now + jobs.LEASE + timedelta(seconds=1), registry) == ["count"]
    assert len(calls) == 1


def test_a_failing_job_is_recorded_and_tried_again(app):
    db = app.extensions["fooddex_db"]

    def boom(s, now):
        raise RuntimeError("disk full")

    registry = {"boom": jobs.Job("boom", boom, every=timedelta(hours=1))}
    assert jobs.run_due(db, ZURICH, at(30, 4), registry) == ["boom"]
    with db.session(1) as s:
        row = s.get(JobRun, "boom")
        assert not row.last_ok and row.last_error == "RuntimeError: disk full" and row.last_run_at is None
        assert row.lease_until is None
    assert jobs.run_due(db, ZURICH, at(30, 4, 1), registry) == ["boom"]  # next tick tries again


def test_purge_sessions_drops_expired_sign_ins(client, app):
    db = app.extensions["fooddex_db"]
    with db.session(1) as s:
        uid = s.query(User).one().id
        s.add(AuthSession(token_hash="x" * 64, user_id=uid, expires_at=datetime.now(UTC) - timedelta(days=1)))
    jobs.run_due(db, ZURICH, datetime.now(UTC), {"purge_sessions": jobs.JOBS["purge_sessions"]})
    with db.session(1) as s:
        assert s.query(AuthSession).count() == 1  # only the live one of the signed-in client
    assert client.get("/api/auth/me").status_code == 200
