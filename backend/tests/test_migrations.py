from pathlib import Path

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine

from fooddex.db import Base
from tests.conftest import ON_POSTGRES, TEST_DB

ROOT = Path(__file__).resolve().parent.parent


def test_one_migration_head():
    # Two PRs that both take the next number leave two heads, and the server stops at start-up (migrate).
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "migrations"))
    heads = ScriptDirectory.from_config(cfg).get_heads()
    assert len(heads) == 1, f"migrations have {len(heads)} heads {heads}: merge main and renumber yours (AGENTS.md)"


def test_migrations_match_models(tmp_path):
    # On Postgres too when the tests run there: a server for several households runs on Postgres.
    url = TEST_DB if ON_POSTGRES else f"sqlite:///{tmp_path / 'm.db'}"
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "migrations"))
    cfg.set_main_option("sqlalchemy.url", url)
    command.upgrade(cfg, "head")
    with create_engine(url).connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn), Base.metadata)
    assert diff == []


def test_old_stores_become_chains_and_branches(tmp_path):
    url = f"sqlite:///{tmp_path / 'old.db'}"
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "migrations"))
    cfg.set_main_option("sqlalchemy.url", url)
    command.upgrade(cfg, "0002")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.exec_driver_sql("INSERT INTO shopping_lists (id, name, position) VALUES (1, 'Groceries', 0)")
        conn.exec_driver_sql(
            "INSERT INTO stores (id, list_id, name, branch, category_order) VALUES "
            "(1, 1, 'Migros', 'Altstadt', '[\"Fruit and veg\", \"Dairy\"]'), "
            "(2, 1, 'Migros', 'Bahnhof', '[\"Dairy\", \"Fruit and veg\"]'), "
            "(3, 1, 'Bakery', NULL, '[\"Bakery\"]')"
        )
    command.upgrade(cfg, "head")
    with engine.connect() as conn:
        stores = conn.exec_driver_sql("SELECT id, chain_id, name, own_aisles FROM stores ORDER BY id").all()
        chain_aisles = (
            conn.exec_driver_sql("SELECT name FROM aisles WHERE chain_id = 1 ORDER BY position").scalars().all()
        )
        links = conn.exec_driver_sql("SELECT store_id FROM list_stores ORDER BY store_id").scalars().all()
    assert stores == [(1, 1, "Altstadt", 0), (2, 1, "Bahnhof", 1), (3, None, "Bakery", 1)]
    assert chain_aisles == ["Fruit and veg", "Dairy"]
    assert links == [1, 2, 3]


def test_rows_from_before_sync_get_uids(tmp_path):
    url = f"sqlite:///{tmp_path / 'presync.db'}"
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "migrations"))
    cfg.set_main_option("sqlalchemy.url", url)
    command.upgrade(cfg, "0003")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO shopping_lists (id, name, position) VALUES (1, 'Groceries', 0), (2, 'IKEA', 1)"
        )
    command.upgrade(cfg, "head")
    with engine.connect() as conn:
        rows = conn.exec_driver_sql("SELECT uid, rev FROM shopping_lists").all()
        state = conn.exec_driver_sql("SELECT rev FROM sync_state").scalar()
    assert len({uid for uid, _ in rows}) == 2 and all(len(uid) == 36 and rev == 0 for uid, rev in rows)
    assert state == 0
