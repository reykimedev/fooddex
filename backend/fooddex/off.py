"""Barcode lookups against Open Food Facts (open data, ODbL).

Read-only, cached in our own products table, and failing quietly: no network
means the user types the name instead.
"""

import logging

import httpx

log = logging.getLogger(__name__)
USER_AGENT = "Fooddex/0.1 (self-hosted household inventory)"
FIELDS = "product_name,product_name_de,product_name_en,brands,categories_tags,image_front_small_url,quantity"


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
    return {
        "name": name.strip()[:160],
        "brand": (p.get("brands") or "").split(",")[0].strip() or None,
        "category": category_from_tags(p.get("categories_tags") or []),
        "image_url": p.get("image_front_small_url"),
    }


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
