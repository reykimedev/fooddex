import os

import pytest
from sqlalchemy import create_engine

from fooddex import auth, create_app
from fooddex import db as fooddex_db
from fooddex.config import Settings

# Tests run on an in-memory SQLite database unless FOODDEX_TEST_DATABASE_URL names a Postgres database
# (postgresql+psycopg://...). That database is wiped before every test.
TEST_DB = os.environ.get("FOODDEX_TEST_DATABASE_URL") or "sqlite://"
ON_POSTGRES = TEST_DB.startswith("postgresql")


def reset_test_db() -> None:
    """Postgres only: drop every table, so the next test starts empty."""
    if not ON_POSTGRES:
        return
    engine = create_engine(TEST_DB)
    with engine.begin() as conn:
        conn.exec_driver_sql("DROP SCHEMA public CASCADE")
        conn.exec_driver_sql("CREATE SCHEMA public")
    engine.dispose()


@pytest.fixture(autouse=True)
def _fresh_database(monkeypatch):
    """Wipe the Postgres test database, and close every engine a test made so connections don't pile up."""
    reset_test_db()
    made = []
    init = fooddex_db.Database.__init__

    def tracked(self, url):
        init(self, url)
        made.append(self)

    monkeypatch.setattr(fooddex_db.Database, "__init__", tracked)
    yield
    for database in made:
        database.engine.dispose()


OWNER = {"username": "owner", "display_name": "Owner", "password": "correct horse battery"}


@pytest.fixture(autouse=True)
def _reset_rate_limit():
    auth._failures.clear()


@pytest.fixture(autouse=True)
def _no_job_thread(monkeypatch):
    """Tests run jobs themselves (fooddex.jobs.run_due); no background thread."""
    monkeypatch.setenv("FOODDEX_JOBS_ENABLED", "false")


@pytest.fixture()
def app():
    return create_app(
        Settings(
            database_url=TEST_DB,
            off_enabled=False,
            off_builtin=False,
            open_prices_enabled=False,
            builtin_stores=False,
        ),
        create_tables=True,
    )


@pytest.fixture()
def anon(app):
    """A browser that is not signed in."""
    c = app.test_client()
    c.environ_base["HTTP_X_FOODDEX"] = "1"
    return c


@pytest.fixture()
def client(anon):
    """The owner, signed in with a session cookie."""
    assert anon.post("/api/auth/setup", json=OWNER).status_code == 201
    return anon


@pytest.fixture()
def fridge(client):
    return client.post("/api/places", json={"name": "Fridge", "icon": "milk", "colour": "sky"}).get_json()


@pytest.fixture()
def milk(client):
    return client.post(
        "/api/products", json={"name": "Milk 1 l", "barcode": "7610000000000", "category": "Dairy"}
    ).get_json()
