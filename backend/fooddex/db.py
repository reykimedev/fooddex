"""Database access. One server holds many households; a household's session only sees that household.

`Database.session()` inside a request of a signed-in member is scoped to their household (`g.household_id`,
set by fooddex.auth): every SELECT, UPDATE and DELETE on a household table (`fooddex.models.Owned`) gets
`household_id = <theirs>` added, and every new row gets their id. Outside a request (jobs, migrate, sign-in
itself) a session is unscoped unless a household is named: `session(household_id=...)`. A new household row
made in an unscoped session without a household fails on its NOT NULL column instead of landing nowhere.
"""

from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, ORMExecuteState, Session, sessionmaker, with_loader_criteria


class Base(DeclarativeBase):
    pass


HOUSEHOLD = "household_id"
# `session()` without an argument: the signed-in member's household inside a request, else unscoped.
_FROM_REQUEST = object()


class Database:
    def __init__(self, url: str) -> None:
        kwargs = {}
        if url.startswith("sqlite"):
            kwargs["connect_args"] = {"check_same_thread": False}
            if url in ("sqlite://", "sqlite:///:memory:"):
                from sqlalchemy.pool import StaticPool

                kwargs["poolclass"] = StaticPool
        self.engine: Engine = create_engine(url, **kwargs)
        if url.startswith("sqlite"):
            event.listen(self.engine, "connect", _sqlite_pragmas)
        self._factory = sessionmaker(self.engine, expire_on_commit=False)

    @contextmanager
    def session(self, household_id: int | None | object = _FROM_REQUEST) -> Iterator[Session]:
        if household_id is _FROM_REQUEST:
            household_id = request_household()
        s = self._factory()
        if household_id is not None:
            s.info[HOUSEHOLD] = household_id
        try:
            yield s
            s.commit()
        except Exception:
            s.rollback()
            raise
        finally:
            s.close()

    def household_ids(self) -> list[int]:
        from sqlalchemy import select

        from fooddex.models import Household

        with self.session(None) as s:
            return list(s.scalars(select(Household.id).order_by(Household.id)))


def request_household() -> int | None:
    from flask import g, has_request_context

    return g.get(HOUSEHOLD) if has_request_context() else None


def household_of(s: Session) -> int | None:
    return s.info.get(HOUSEHOLD)


@event.listens_for(Session, "do_orm_execute")
def _scope(state: ORMExecuteState) -> None:
    hid = state.session.info.get(HOUSEHOLD)
    if hid is None or state.is_column_load:
        return
    if state.is_select or state.is_update or state.is_delete:
        from fooddex.models import Owned

        state.statement = state.statement.options(
            with_loader_criteria(Owned, lambda cls: cls.household_id == hid, include_aliases=True)
        )


@event.listens_for(Session, "transient_to_pending")
def _own(session: Session, obj) -> None:
    hid = session.info.get(HOUSEHOLD)
    if hid is None:
        return
    from fooddex.models import Owned

    if isinstance(obj, Owned) and obj.household_id is None:
        obj.household_id = hid


def _sqlite_pragmas(conn, _record) -> None:
    cur = conn.cursor()
    cur.execute("PRAGMA foreign_keys=ON")
    cur.execute("PRAGMA journal_mode=WAL")
    cur.close()
