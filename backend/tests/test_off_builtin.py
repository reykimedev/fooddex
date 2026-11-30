import importlib.util
import json
from pathlib import Path

import pytest

from fooddex import off, off_builtin
from fooddex.config import Settings

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "off_builtin.py"
spec = importlib.util.spec_from_file_location("off_builtin_script", SCRIPT)
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)

SWISS = {
    "code": "7610000000017",
    "product_name": "Lait entier",
    "product_name_de": "Vollmilch",
    "quantity": "1 l",
    "brands": "Emmi,Migros",
    "countries_tags": ["en:switzerland", "en:france"],
    "categories_tags": ["en:dairies", "en:milks"],
    "labels_tags": ["en:organic", "en:green-dot"],
    "nutriments": {"energy-kcal_100g": 64, "fat_100g": 3.5, "lactose_100g": 4.7},
    "ingredients_text_de": "Vollmilch &quot;UHT&quot;",
    "ecoscore_grade": "b",
    "serving_size": "250 ml",
    "images": {"front_de": {"rev": "7"}, "nutrition_fr": {"rev": "9"}},
    "unique_scans_n": 12,
}
FRENCH = SWISS | {"code": "3000000000016", "countries_tags": ["en:france"]}
NAMELESS = SWISS | {"code": "7610000000024", "product_name": "", "product_name_de": ""}
NEWER_IMAGES = SWISS | {
    "code": "40000017",
    "images": {"selected": {"front": {"fr": {"rev": 3}}}},
    "nutriments": {},
    "nutrition": {
        "aggregated_set": {
            "per": "100ml",
            "preparation": "as_sold",
            "nutrients": {
                "energy-kcal": {"unit": "kcal", "value": 64},
                "fat": {"unit": "g", "value": 3.5},
                "salt": {"unit": "mg", "value": 100},
                "magnesium": {"unit": "mg", "value": 10},
            },
        }
    },
}


@pytest.fixture()
def data(tmp_path):
    src = tmp_path / "dump.jsonl"
    src.write_text("\n".join(json.dumps(p) for p in (SWISS, FRENCH, NAMELESS, NEWER_IMAGES)) + "\n")
    dest = tmp_path / "off_ch.db"
    assert build.build(str(src), dest) == 2
    return dest


def test_build_keeps_swiss_products_with_a_name(data):
    assert off_builtin.info(data)["products"] == 2
    assert off_builtin.raw("3000000000016", data) is None
    assert off_builtin.raw("7610000000024", data) is None
    p = off_builtin.raw("7610000000017", data)
    assert set(p) <= set(off.FIELDS.split(",")) and "countries_tags" not in p and "images" not in p
    assert p["nutriments"] == {"energy-kcal_100g": 64, "fat_100g": 3.5}
    base = "https://images.openfoodfacts.org/images/products/761/000/000/0017"
    assert p["image_front_small_url"] == f"{base}/front_de.7.200.jpg"
    assert p["image_nutrition_url"] == f"{base}/nutrition_fr.9.400.jpg"
    assert "image_ingredients_url" not in p
    newer = off_builtin.raw("40000017", data)
    assert newer["image_front_url"] == "https://images.openfoodfacts.org/images/products/40000017/front_fr.3.400.jpg"
    assert "nutrition" not in newer
    assert off_builtin.lookup("40000017", data)["nutrition"] == {"energy_kcal": 64.0, "fat": 3.5, "salt": 0.1}


def test_newer_nutrition_data_from_the_api():
    assert off.nutrition_set(NEWER_IMAGES["nutrition"]) == {"energy_kcal": 64.0, "fat": 3.5, "salt": 0.1}
    prepared = {"aggregated_set": NEWER_IMAGES["nutrition"]["aggregated_set"] | {"preparation": "prepared"}}
    assert off.nutrition_set(prepared) == {} and off.nutrition_set(None) == {}


def test_builtin_lookup_parses_like_the_api(data):
    info = off_builtin.lookup("7610000000017", data)
    assert info["name"] == "Vollmilch 1 l" and info["brand"] == "Emmi"
    assert info["labels"] == ["en:organic", "en:green-dot"]
    d = off.details(info["off_data"])
    assert d["brands"] == ["Emmi", "Migros"] and d["ingredients"] == 'Vollmilch "UHT"'
    assert d["ecoscore"] == "b" and d["serving_size"] == "250 ml"
    assert d["image_front"].endswith("front_de.7.400.jpg")


def test_no_data_file_means_no_answer(tmp_path):
    assert off_builtin.lookup("7610000000017", tmp_path / "missing.db") is None
    assert off_builtin.info(tmp_path / "missing.db") == {"products": 0, "exported": None}


def test_scan_finds_builtin_product_without_the_network(data, monkeypatch):
    from fooddex import create_app
    from tests.conftest import OWNER

    monkeypatch.setattr(off_builtin, "PATH", data)
    monkeypatch.setattr(off, "lookup", lambda *a, **k: pytest.fail("asked Open Food Facts online"))
    app = create_app(
        Settings(database_url="sqlite://", off_enabled=True, open_prices_enabled=False), create_tables=True
    )
    c = app.test_client()
    c.environ_base["HTTP_X_FOODDEX"] = "1"
    assert c.post("/api/auth/setup", json=OWNER).status_code == 201
    r = c.get("/api/products/barcode/7610000000017")
    assert r.status_code == 200
    p = r.get_json()
    assert p["found"] == "open_food_facts" and p["source"] == "off" and p["name"] == "Vollmilch 1 l"
    assert p["details"]["brands"] == ["Emmi", "Migros"]
    assert c.get("/api/products/barcode/7610000000017").get_json()["found"] == "local"
    # First scan, found on Open Food Facts: in the history right away, not in stock.
    h = c.get("/api/history/barcode/7610000000017").get_json()
    assert h["in_history"] and h["stock"] == [] and h["times_added"] == 0


def test_details_of_a_hand_made_product_are_empty():
    assert off.details({}) == {
        "generic_name": None,
        "brands": [],
        "brand_owner": None,
        "ingredients": None,
        "ingredients_en": None,
        "origins": None,
        "serving_size": None,
        "ecoscore": None,
        "stores": None,
        "image_front": None,
        "image_ingredients": None,
        "image_nutrition": None,
    }
