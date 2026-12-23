"""Households: each one gets its own copy of the starter data when it is made.

Starter items, categories, built-in chains and brands are copied into the household (not shared), so a
household's edits, hidden rows and deletes never touch another household. Catalog updates reach every
household through `update_all` (on `python -m fooddex migrate` and on start in development).
"""

from sqlalchemy.orm import Session

from fooddex import sync  # noqa: F401  (counts every write below for the phones; the migrate command loads nothing else)
from fooddex.config import Settings
from fooddex.db import HOUSEHOLD, Database
from fooddex.models import Household


def seed(s: Session, cfg: Settings) -> None:
    """Add the starter data this household lacks; update starter rows it never edited."""
    from fooddex.catalog import sync_catalog

    sync_catalog(s)
    if cfg.builtin_stores:
        from fooddex.builtin_stores import sync_builtin_chains

        sync_builtin_chains(s)


def create(s: Session, cfg: Settings, name: str = "Home") -> Household:
    """A new household with its starter data. `s` may be unscoped; it is scoped to the new household after."""
    home = Household(name=name)
    s.add(home)
    s.flush()
    s.info[HOUSEHOLD] = home.id
    seed(s, cfg)
    return home


def for_new_owner(s: Session, cfg: Settings) -> Household:
    """The household a new owner sets up: one without members (made by `python -m fooddex seed`), else a new one."""
    from sqlalchemy import exists, select

    from fooddex.models import User

    empty = s.scalar(
        select(Household).where(~exists().where(User.household_id == Household.id)).order_by(Household.id).limit(1)
    )
    if empty is None:
        return create(s, cfg)
    s.info[HOUSEHOLD] = empty.id
    return empty


def update_all(database: Database, cfg: Settings) -> None:
    """Catalog and built-in chain updates for every household, one transaction each."""
    for hid in database.household_ids():
        with database.session(hid) as s:
            seed(s, cfg)
