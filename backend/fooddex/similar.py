"""Similar products: when checking one, which products like it has the household had?

A score from what two products share: their item type, words in the name, Open Food Facts category
tags, ingredients and shop category. A new mustard finds the two mustards already rated.
"""

import re

from fooddex.models import Product

THRESHOLD = 2.0
# Words that say nothing about what a product is.
_NOISE = {"and", "with", "the", "mit", "und", "der", "die", "das", "von", "for", "pack", "bio", "organic"}


def _words(p: Product) -> set[str]:
    brand = set(re.findall(r"[^\W\d_]+", (p.brand or "").lower()))
    words = set(re.findall(r"[^\W\d_]{3,}", p.name.lower()))
    return words - brand - _NOISE


def _ingredients(p: Product) -> set[str]:
    data = p.off_data if isinstance(p.off_data, dict) else {}
    text = data.get("ingredients_text_de") or data.get("ingredients_text") or ""
    parts = re.split(r"[,;:()\[\]]", str(text).lower())
    return {" ".join(re.findall(r"[^\W\d_]+", part)) for part in parts} - {""}


def _overlap(a: set[str], b: set[str]) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def score(a: Product, b: Product) -> float:
    """How alike two products are; THRESHOLD or more counts as similar."""
    points = 0.0
    if a.type_id is not None and a.type_id == b.type_id:
        points += 3
    points += min(2 * len(_words(a) & _words(b)), 4)
    points += 3 * _overlap(set(a.off_categories or []), set(b.off_categories or []))
    points += 2 * _overlap(_ingredients(a), _ingredients(b))
    if a.category == b.category and a.category != "Other":
        points += 0.5
    return points


def similar(product: Product, candidates: list[Product], limit: int = 5) -> list[Product]:
    """The candidates most like `product` (never itself), best match first."""
    scored = [(score(product, c), c.id, c) for c in candidates if c.id != product.id]
    hits = sorted((x for x in scored if x[0] >= THRESHOLD), key=lambda x: (-x[0], -x[1]))
    return [c for _, _, c in hits[:limit]]
