import pytest

from fooddex import auth, create_app
from fooddex.config import Settings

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
            database_url="sqlite://",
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
