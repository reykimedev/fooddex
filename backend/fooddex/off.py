"""Barcode lookups against Open Food Facts (open data, ODbL).

Read-only, cached in our own products table, and failing quietly: no network
means the user types the name instead.
"""

import logging
import re

import httpx

log = logging.getLogger(__name__)
USER_AGENT = "Fooddex/0.1 (self-hosted household inventory)"
# What we use now, plus fields kept in products.off_data for later (ingredients, origins, stores, ...).
FIELDS = ",".join(
    [
        "product_name",
        "product_name_de",
        "product_name_en",
        "generic_name",
        "generic_name_de",
        "brands",
        "brands_tags",
        "brand_owner",
        "quantity",
        "product_quantity",
        "product_quantity_unit",
        "categories_tags",
        "labels_tags",
        "allergens_tags",
        "traces_tags",
        "nutriments",
        "nutriscore_grade",
        "nova_group",
        "ecoscore_grade",
        "conservation_conditions",
        "conservation_conditions_de",
        "conservation_conditions_en",
        "ingredients_text",
        "ingredients_text_de",
        "image_front_small_url",
        "image_front_url",
        "image_ingredients_url",
        "image_nutrition_url",
        "origins",
        "stores",
        "stores_tags",
        "packaging_tags",
        "countries_tags",
    ]
)
# Kept per 100 g or ml, under our own names.
NUTRIMENTS = {
    "energy-kcal_100g": "energy_kcal",
    "fat_100g": "fat",
    "saturated-fat_100g": "saturated_fat",
    "carbohydrates_100g": "carbohydrates",
    "sugars_100g": "sugars",
    "fiber_100g": "fiber",
    "proteins_100g": "proteins",
    "salt_100g": "salt",
}
_TAKEN = {
    "product_name",
    "product_name_de",
    "product_name_en",
    "brands",
    "quantity",
    "product_quantity",
    "product_quantity_unit",
    "categories_tags",
    "labels_tags",
    "allergens_tags",
    "traces_tags",
    "nutriments",
    "nutriscore_grade",
    "nova_group",
    "conservation_conditions",
    "conservation_conditions_de",
    "conservation_conditions_en",
    "image_front_small_url",
}


def lookup(base_url: str, barcode: str, client: httpx.Client | None = None) -> dict | None:
    url = f"{base_url}/api/v2/product/{barcode}.json"
    try:
        c = client or httpx.Client(timeout=5, headers={"User-Agent": USER_AGENT})
        r = c.get(url, params={"fields": FIELDS})
        if r.status_code == 404:
            return None
        r.raise_for_status()
        data = r.json()
    except (httpx.HTTPError, ValueError) as e:
        log.warning("open food facts lookup failed", extra={"barcode": barcode, "error": str(e)})
        return None
    if data.get("status") != 1:
        return None
    p = data.get("product") or {}
    name = p.get("product_name_de") or p.get("product_name") or p.get("product_name_en")
    if not name:
        return None
    if p.get("quantity"):
        name = f"{name} {p['quantity']}"
    tags = _tags(p.get("categories_tags"))
    amount, unit = package_size(p)
    nutriments = p.get("nutriments") if isinstance(p.get("nutriments"), dict) else {}
    storage = (
        p.get("conservation_conditions_de") or p.get("conservation_conditions") or p.get("conservation_conditions_en")
    )
    nova = p.get("nova_group")
    grade = str(p.get("nutriscore_grade") or "").lower()
    return {
        "name": name.strip()[:160],
        "brand": (p.get("brands") or "").split(",")[0].strip()[:120] or None,
        "category": category_from_tags(tags),
        "image_url": p.get("image_front_small_url"),
        "package_amount": amount,
        "package_unit": unit,
        "off_categories": tags,
        "labels": _tags(p.get("labels_tags")),
        "allergens": _tags(p.get("allergens_tags")),
        "traces": _tags(p.get("traces_tags")),
        "nutrition": {
            ours: round(float(v), 2)
            for theirs, ours in NUTRIMENTS.items()
            if isinstance(v := nutriments.get(theirs), int | float) and not isinstance(v, bool)
        },
        "nutriscore": grade if grade in ("a", "b", "c", "d", "e") else None,
        "nova": int(nova) if isinstance(nova, int | float) and 1 <= nova <= 4 else None,
        "storage": str(storage).strip()[:1000] if storage else None,
        "form": form_from_tags(tags),
        "off_data": {k: v for k, v in p.items() if k not in _TAKEN and v not in (None, "", [], {})},
    }


def _tags(value) -> list[str]:
    return [t for t in value if isinstance(t, str)][:100] if isinstance(value, list) else []


UNITS = {"g": "g", "kg": "kg", "mg": "mg", "ml": "ml", "cl": "cl", "dl": "dl", "l": "l"}


def package_size(p: dict) -> tuple[float | None, str | None]:
    """1000 ml, 265 g: from product_quantity and its unit, else from a simple quantity text ("1 l", "500 g")."""
    amount, unit = p.get("product_quantity"), str(p.get("product_quantity_unit") or "").lower()
    try:
        value = float(str(amount).replace(",", ".")) if amount not in (None, "") else None
    except ValueError:
        value = None
    if value and value > 0 and unit in UNITS:
        return value, UNITS[unit]
    m = re.fullmatch(r"\s*(\d+(?:[.,]\d+)?)\s*(kg|mg|g|ml|cl|dl|l)\s*", str(p.get("quantity") or "").lower())
    if m:
        return float(m.group(1).replace(",", ".")), UNITS[m.group(2)]
    return None, None


# How a product is kept, from its categories, first match wins. Frozen and tinned have their own aisle.
FORMS = [
    ("frozen", ("en:frozen-foods",)),
    ("tinned", ("en:canned-foods", "en:semi-preserved-foods")),
    ("dried", ("en:dried-products",)),
    ("chilled", ("en:refrigerated-foods",)),
    ("fresh", ("en:fresh-foods",)),
]
FORM_CATEGORY = {"frozen": "Frozen", "tinned": "Tins and jars"}

# The labels the apps show as chips and filter by (Open Food Facts labels taxonomy). Others are kept, not shown.
SHOWN_LABELS = {
    "en:organic": "organic",
    "en:no-lactose": "lactose_free",
    "en:vegan": "vegan",
    "en:no-gluten": "gluten_free",
    "en:made-in-swiss": "swiss",
    "en:suisse-garantie": "swiss",
}


def form_from_tags(tags: list[str]) -> str | None:
    for form, wanted in FORMS:
        if any(t in tags for t in wanted):
            return form
    return None


def form_from_key(key: str) -> str | None:
    """Starter items name their form: frozen_peas, canned_lentils, dried_beans."""
    for prefix, form in (("frozen_", "frozen"), ("canned_", "tinned"), ("tinned_", "tinned"), ("dried_", "dried")):
        if key.startswith(prefix):
            return form
    return None


# Open Food Facts category tags mapped to the aisles a store is sorted by.
CATEGORY_TAGS = [
    ("en:dairies", "Dairy"),
    ("en:cheeses", "Dairy"),
    ("en:breads", "Bakery"),
    ("en:fruits", "Fruit and veg"),
    ("en:vegetables", "Fruit and veg"),
    ("en:meats", "Meat and fish"),
    ("en:fishes", "Meat and fish"),
    ("en:frozen-foods", "Frozen"),
    ("en:beverages", "Drinks"),
    ("en:snacks", "Snacks"),
    ("en:breakfasts", "Breakfast"),
    ("en:pastas", "Pasta and rice"),
    ("en:rices", "Pasta and rice"),
    ("en:condiments", "Spices and sauces"),
    ("en:canned-foods", "Tins and jars"),
]


def category_from_tags(tags: list[str]) -> str:
    for tag, cat in CATEGORY_TAGS:
        if tag in tags:
            return cat
    return "Other"
