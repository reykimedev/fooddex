"""Scheduled server work (#45): an in-app job worker, as the handbook asks for.

A job is a function of a database session, registered with how often it runs: every so often
(`every`) or once a day after a local time (`daily_at`, in `Settings.timezone`). A background thread
in the server looks every minute for jobs that are due; `python -m fooddex jobs` does the same once,
for a cron job or a Kubernetes CronJob instead.

- One runner at a time: a job is taken by setting a lease on its `job_runs` row with one UPDATE that
  only succeeds while nobody else holds it, so several server processes never run it twice.
- Missed runs (the server was down) catch up once, not once per missed day.
- Jobs must be idempotent: a run that fails is tried again at the next tick.
"""

import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import delete, or_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from fooddex.db import Database
from fooddex.models import AuthSession, Invite, JobRun

log = logging.getLogger(__name__)

LEASE = timedelta(minutes=10)
TICK_SECONDS = 60


@dataclass(frozen=True)
class Job:
    name: str
    run: Callable[[Session, datetime], None]
    every: timedelta | None = None
    daily_at: time | None = None


JOBS: dict[str, Job] = {}


def job(name: str, *, every: timedelta | None = None, daily_at: time | None = None):
    """Registers a job. Give `every` or `daily_at`."""
    if (every is None) == (daily_at is None):
        raise ValueError("a job runs `every` so often or `daily_at` a time")

    def register(fn: Callable[[Session, datetime], None]):
        JOBS[name] = Job(name, fn, every, daily_at)
        return fn

    return register


def _aware(d: datetime | None) -> datetime | None:
    return d.replace(tzinfo=UTC) if d is not None and d.tzinfo is None else d


def is_due(j: Job, last: datetime | None, now: datetime, tz: ZoneInfo) -> bool:
    """Never ran: due. `every`: that long since the last run. `daily_at`: today's time has passed
    (local time) and the last run was before it. However many runs were missed, one run catches up."""
    if last is None:
        return True
    if j.every is not None:
        return now - last >= j.every
    local = now.astimezone(tz)
    today = datetime.combine(local.date(), j.daily_at, tz)  # type: ignore[arg-type]
    slot = today if local >= today else today - timedelta(days=1)
    return last < slot


def _take(db: Database, name: str, now: datetime) -> bool:
    """Takes the job's lease; False when another runner holds it."""
    with db.session() as s:
        if s.get(JobRun, name) is None:
            try:
                with s.begin_nested():
                    s.add(JobRun(name=name, last_ok=True))
            except IntegrityError:
                pass  # another runner added it first
        r = s.execute(
            update(JobRun)
            .where(JobRun.name == name, or_(JobRun.lease_until.is_(None), JobRun.lease_until < now))
            .values(lease_until=now + LEASE)
        )
        return r.rowcount == 1


def run_due(db: Database, tz: ZoneInfo, now: datetime | None = None, jobs: dict[str, Job] | None = None) -> list[str]:
    """Runs every job that is due and not taken by another runner. Returns the names that ran."""
    now = now or datetime.now(UTC)
    ran = []
    for j in (jobs if jobs is not None else JOBS).values():
        with db.session() as s:
            row = s.get(JobRun, j.name)
            last = _aware(row.last_run_at) if row else None
        if not is_due(j, last, now, tz) or not _take(db, j.name, now):
            continue
        error = None
        try:
            with db.session() as s:
                j.run(s, now)
        except Exception as e:  # a failing job must not stop the others or the server
            log.exception("job %s failed", j.name)
            error = f"{type(e).__name__}: {e}"[:2000]
        with db.session() as s:
            row = s.get(JobRun, j.name)
            assert row is not None
            # A failed run keeps its old time, so the next tick tries again.
            if error is None:
                row.last_run_at = now
            row.last_ok, row.last_error, row.lease_until = error is None, error, None
        ran.append(j.name)
        log.info("job %s %s", j.name, "done" if error is None else "failed")
    return ran


def start_worker(db: Database, tz: ZoneInfo) -> threading.Thread:
    """The background thread in the server process: looks for due jobs every minute."""
    stop = threading.Event()

    def loop() -> None:
        while not stop.wait(TICK_SECONDS):
            try:
                run_due(db, tz)
            except Exception:
                log.exception("job worker tick failed")

    t = threading.Thread(target=loop, name="fooddex-jobs", daemon=True)
    t.stop = stop  # type: ignore[attr-defined]
    t.start()
    return t


# The jobs. Others register next to the code they belong to (backups, reminders, ...).


@job("purge_sessions", daily_at=time(4, 0))
def purge_sessions(s: Session, now: datetime) -> None:
    """Expired sign-ins and invites are useless: they go once a day."""
    s.execute(delete(AuthSession).where(AuthSession.expires_at < now))
    s.execute(delete(Invite).where(Invite.expires_at < now - timedelta(days=30)))
