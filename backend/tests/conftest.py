import pytest

from fooddex import create_app
from fooddex.config import Settings


@pytest.fixture()
def app():
    return create_app(Settings(database_url="sqlite://", off_enabled=False), create_tables=True)


@pytest.fixture()
def client(app):
    return app.test_client()


@pytest.fixture()
def fridge(client):
    return client.post("/api/places", json={"name": "Fridge", "icon": "milk", "colour": "sky"}).get_json()


@pytest.fixture()
def milk(client):
    return client.post(
        "/api/products", json={"name": "Milk 1 l", "barcode": "7610000000000", "category": "Dairy"}
    ).get_json()
