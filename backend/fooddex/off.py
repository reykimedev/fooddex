"""Barcode lookups against Open Food Facts (open data, ODbL).

Read-only, cached in our own products table, and failing quietly: no network
means the user types the name instead.
"""

import html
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
        "nutrition",
        "nutriscore_grade",
        "nova_group",
        "ecoscore_grade",
        "conservation_conditions",
        "conservation_conditions_de",
        "conservation_conditions_en",
        "ingredients_text",
        "ingredients_text_de",
        "ingredients_text_en",
        "image_front_small_url",
        "image_front_url",
        "serving_size",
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
    "quantity",
    "product_quantity",
    "product_quantity_unit",
    "categories_tags",
    "labels_tags",
    "allergens_tags",
    "traces_tags",
    "nutriments",
    "nutrition",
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
    return parse(data.get("product") or {})


def parse(p: dict) -> dict | None:
    """Our product fields from an Open Food Facts product (API answer or dump line). None without a name."""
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
        "pack_count": pack_count(p),
        "off_categories": tags,
        "labels": _tags(p.get("labels_tags")),
        "allergens": _tags(p.get("allergens_tags")),
        "traces": _tags(p.get("traces_tags")),
        "nutrition": {
            ours: round(float(v), 2)
            for theirs, ours in NUTRIMENTS.items()
            if isinstance(v := nutriments.get(theirs), int | float) and not isinstance(v, bool)
        }
        or nutrition_set(p.get("nutrition")),
        "nutriscore": grade if grade in ("a", "b", "c", "d", "e") else None,
        "nova": int(nova) if isinstance(nova, int | float) and 1 <= nova <= 4 else None,
        "storage": str(storage).strip()[:1000] if storage else None,
        "form": form_from_tags(tags),
        "off_data": {k: v for k, v in p.items() if k in _KEPT and v not in (None, "", [], {})},
    }


_KEPT = set(FIELDS.split(",")) - _TAKEN


def details(off_data: dict | None) -> dict:
    """The Open Food Facts details kept in products.off_data that the apps show (read-only, may be empty)."""
    d = off_data if isinstance(off_data, dict) else {}

    def text(*keys: str, limit: int = 2000) -> str | None:
        for k in keys:
            if isinstance(v := d.get(k), str) and v.strip():
                return html.unescape(v).strip()[:limit]  # some Open Food Facts texts carry &quot; and the like
        return None

    brands = [b.strip() for b in (text("brands") or "").split(",") if b.strip()]
    grade = (text("ecoscore_grade") or "").lower()
    return {
        "generic_name": text("generic_name_de", "generic_name", limit=200),
        "brands": brands,
        "brand_owner": text("brand_owner", limit=200),
        "ingredients": text("ingredients_text_de", "ingredients_text"),
        # In English when Open Food Facts has it, else the product's own language.
        "ingredients_en": text("ingredients_text_en", "ingredients_text"),
        "origins": text("origins", limit=300),
        "serving_size": text("serving_size", limit=60),
        "ecoscore": grade if grade in ("a", "b", "c", "d", "e") else None,
        "stores": text("stores", limit=300),
        "image_front": text("image_front_url", limit=500),
        "image_ingredients": text("image_ingredients_url", limit=500),
        "image_nutrition": text("image_nutrition_url", limit=500),
    }


_GRAMS = {"g": 1, "mg": 0.001, "µg": 0.000001, "kcal": 1}


def nutrition_set(nutrition) -> dict[str, float]:
    """Per 100 g or ml from the newer Open Food Facts nutrition data (nutrition.aggregated_set), as sold."""
    agg = nutrition.get("aggregated_set") if isinstance(nutrition, dict) else None
    if not isinstance(agg, dict) or agg.get("per") not in ("100g", "100ml") or agg.get("preparation") != "as_sold":
        return {}
    nutrients = agg.get("nutrients") if isinstance(agg.get("nutrients"), dict) else {}
    out = {}
    for theirs, ours in NUTRIMENTS.items():
        n = nutrients.get(theirs.removesuffix("_100g"))
        if not isinstance(n, dict) or (factor := _GRAMS.get(n.get("unit"))) is None:
            continue
        if isinstance(v := n.get("value"), int | float) and not isinstance(v, bool):
            out[ours] = round(float(v) * factor, 2)
    return out


def _tags(value) -> list[str]:
    return [t for t in value if isinstance(t, str)][:100] if isinstance(value, list) else []


UNITS = {"g": "g", "kg": "kg", "mg": "mg", "ml": "ml", "cl": "cl", "dl": "dl", "l": "l"}


# A multipack quantity text: "6 x 1,5 l", "4 × 125 g".
MULTIPACK = re.compile(r"\s*(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(kg|mg|g|ml|cl|dl|l)\s*")


def pack_count(p: dict) -> int | None:
    """How many pieces a multipack holds ("6 x 1,5 l" -> 6); None for a single pack."""
    m = MULTIPACK.fullmatch(str(p.get("quantity") or "").lower())
    return int(m.group(1)) if m and 1 < int(m.group(1)) <= 1000 else None


def package_size(p: dict) -> tuple[float | None, str | None]:
    """1000 ml, 265 g: one piece of a multipack ("6 x 1,5 l" -> 1.5 l), else from product_quantity and its
    unit, else from a simple quantity text ("1 l", "500 g").
    """
    if m := MULTIPACK.fullmatch(str(p.get("quantity") or "").lower()):
        return float(m.group(2).replace(",", ".")), UNITS[m.group(3)]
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
FORM_CATEGORY = {"frozen": "Frozen", "tinned": "Tins"}

# The labels the apps show as chips and filter by (Open Food Facts labels taxonomy). Others are kept, not shown.
SHOWN_LABELS = {
    "en:organic": "organic",
    "en:no-lactose": "lactose_free",
    "en:vegan": "vegan",
    "en:no-gluten": "gluten_free",
    "en:made-in-swiss": "swiss",
    "en:suisse-garantie": "swiss",
}


# What keeps its own category although its form has one: jars and coconut milk are "tinned" too.
FORM_STAYS = {"tinned": {"Jars", "Asian", "Mexican", "Oriental", "International"}, "frozen": {"Ice cream"}}


def form_category(form: str | None, category: str) -> str | None:
    """Where a form keeps an item, whatever its category: frozen peas in Frozen."""
    return None if category in FORM_STAYS.get(form or "", ()) else FORM_CATEGORY.get(form or "")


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


# Open Food Facts category tags mapped to our categories; the first one a product has wins. The phone has the
# same list (packages/core/src/offLookup.ts).
CATEGORY_TAGS = [
    ("en:plant-based-milk-alternatives", "Dairy"),
    ("en:cheeses", "Cheese"),
    ("en:eggs", "Eggs"),
    ("en:ice-creams-and-sorbets", "Ice cream"),
    ("en:frozen-foods", "Frozen"),
    ("en:dairies", "Dairy"),
    ("en:breads", "Bread"),
    ("en:meat-alternatives", "Meat alternatives"),
    ("en:olives", "Jars"),
    ("en:pickles", "Jars"),
    ("en:canned-foods", "Tins"),
    ("en:fishes", "Fish"),
    ("en:seafood", "Fish"),
    ("en:meats", "Meat"),
    ("en:dried-fruits", "Dried fruit"),
    ("en:nuts", "Nuts"),
    ("en:wines", "Wine"),
    ("en:beers", "Beer"),
    ("en:alcoholic-beverages", "Alcohol"),
    ("en:coffees", "Coffee"),
    ("en:teas", "Tea"),
    ("en:waters", "Water"),
    ("en:fruit-juices", "Juice"),
    ("en:beverages", "Drinks"),
    ("en:breakfast-cereals", "Cereals"),
    ("en:honeys", "Honey"),
    ("en:jams", "Jam"),
    ("en:spreads", "Spreads"),
    ("en:crisps", "Savoury snacks"),
    ("en:crackers", "Savoury snacks"),
    ("en:salty-snacks", "Savoury snacks"),
    ("en:chocolates", "Chocolate"),
    ("en:sweet-snacks", "Sweets"),
    ("en:confectioneries", "Sweets"),
    ("en:snacks", "Savoury snacks"),
    ("en:pastas", "Pasta"),
    ("en:rices", "Rice"),
    ("en:cereal-grains", "Grains"),
    ("en:pulses", "Pulses"),
    ("en:soups", "Soups"),
    ("en:broths", "Stock"),
    ("en:vinegars", "Vinegar"),
    ("en:vegetable-oils", "Oil"),
    ("en:spices", "Spices"),
    ("en:mustards", "Condiments"),
    ("en:ketchup", "Condiments"),
    ("en:mayonnaises", "Condiments"),
    ("en:sauces", "Sauces"),
    ("en:condiments", "Sauces"),
    ("en:flours", "Baking"),
    ("en:sugars", "Baking"),
    ("en:meals", "Ready meals"),
    ("en:fruits", "Fruit"),
    ("en:vegetables", "Vegetables"),
    ("en:breakfasts", "Cereals"),
]


def category_from_tags(tags: list[str]) -> str:
    for tag, cat in CATEGORY_TAGS:
        if tag in tags:
            return cat
    return "Other"
