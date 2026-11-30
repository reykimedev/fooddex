import io

import pytest

from fooddex.config import Settings
from tests.conftest import TEST_DB

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64


@pytest.fixture()
def app(tmp_path):
    from fooddex import create_app

    return create_app(
        Settings(
            database_url=TEST_DB,
            off_enabled=False,
            off_builtin=False,
            open_prices_enabled=False,
            builtin_stores=False,
            photo_dir=str(tmp_path / "photos"),
        ),
        create_tables=True,
    )


def _upload(client, pid, data, name="p.jpg"):
    return client.post(f"/api/products/{pid}/photo", data={"photo": (io.BytesIO(data), name)})


def test_photo_becomes_the_products_picture(client, app, milk):
    r = _upload(client, milk["id"], JPEG)
    assert r.status_code == 200
    url = r.get_json()["image_url"]
    assert "/api/photos/" in url and url.endswith(".jpg")
    path = url[url.index("/api/photos/") :]
    # Loads without a session (a phone's image view sends none); the name is the secret.
    anon = app.test_client()
    got = anon.get(path)
    assert got.status_code == 200 and got.data == JPEG
    # A new photo replaces the old one, file included.
    url2 = _upload(client, milk["id"], b"\x89PNG\r\n\x1a\n" + b"\x00" * 16, "p.png").get_json()["image_url"]
    assert url2.endswith(".png") and anon.get(path).status_code == 404


def test_only_pictures_are_taken(client, milk):
    assert _upload(client, milk["id"], b"<html>hi</html>").status_code == 415
    assert client.post(f"/api/products/{milk['id']}/photo", data={}).status_code == 422
    assert _upload(client, 999, JPEG).status_code == 404
    assert client.get("/api/photos/..%2Fsecret").status_code == 404
