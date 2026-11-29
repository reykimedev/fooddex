"""Build backend/fooddex/off_ch.db, the Open Food Facts products built into Fooddex.

Reads the Open Food Facts JSONL dump (https://world.openfoodfacts.org/data, also on
https://openfoodfacts-ds.s3.eu-west-3.amazonaws.com/openfoodfacts-products.jsonl.gz) from stdin or a
.jsonl/.jsonl.gz file, keeps the products sold in Switzerland (countries_tags en:switzerland) that have
a name, and only the fields Fooddex asks the API for (fooddex.off.FIELDS). Photo addresses are built
from the product's selected images, as the API sends them.

    cd backend && curl -s <dump url> | gzip -dc | grep -F '"en:switzerland"' \\
        | uv run python ../scripts/off_builtin.py - fooddex/off_ch.db

Data: Open Food Facts contributors, Open Database License 1.0. Keep backend/fooddex/OFF_DATA.md with it.
"""

import gzip
import json
import random
import re
import sqlite3
import sys
import zlib
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from fooddex import off  # noqa: E402

COUNTRY = "en:switzerland"
FIELDS = off.FIELDS.split(",")
IMAGES = "https://images.openfoodfacts.org/images/products"
LANGS = ("de", "fr", "it", "en")
# Nutriments per 100 g are all Fooddex reads; the dump has hundreds more.
NUTRIMENTS = set(off.NUTRIMENTS)
LONG_TEXT = 1500


def image_path(code: str) -> str:
    """0007200000021 -> 000/720/000/0021, short codes stay whole (Open Food Facts layout)."""
    if len(code) < 13:
        return code
    code = code.zfill(13)
    return f"{code[:3]}/{code[3:6]}/{code[6:9]}/{code[9:]}"


def selected(p: dict, kind: str) -> tuple[str, str] | None:
    """(lang, rev) of the chosen image of a kind (front, ingredients, nutrition), German first."""
    images = p.get("images") or {}
    lang_main = p.get("lang") or p.get("lc") or "de"
    if isinstance(images.get("selected"), dict):  # newer dumps: images.selected.front.de
        by_lang = images["selected"].get(kind) or {}
        for lang in (*LANGS, lang_main, *by_lang):
            if isinstance(img := by_lang.get(lang), dict) and img.get("rev"):
                return lang, str(img["rev"])
        return None
    for lang in (*LANGS, lang_main):  # older dumps: images.front_de
        if isinstance(img := images.get(f"{kind}_{lang}"), dict) and img.get("rev"):
            return lang, str(img["rev"])
    return None


def image_url(p: dict, kind: str, size: str) -> str | None:
    if not (sel := selected(p, kind)):
        return None
    lang, rev = sel
    return f"{IMAGES}/{image_path(p['code'])}/{kind}_{lang}.{rev}.{size}.jpg"


def slim(p: dict) -> dict | None:
    """The product as the API answers `?fields=off.FIELDS`, or None when Fooddex would not use it."""
    code = str(p.get("code") or "")
    if not re.fullmatch(r"\d{8,14}", code) or COUNTRY not in (p.get("countries_tags") or []):
        return None
    if p.get("obsolete"):
        return None
    out = {k: p[k] for k in FIELDS if p.get(k) not in (None, "", [], {})}
    if isinstance(n := out.get("nutriments"), dict):
        out["nutriments"] = {k: v for k, v in n.items() if k in NUTRIMENTS}
    if nutrients := off.nutrition_set(out.pop("nutrition", None)):  # newer dumps: nutrition.aggregated_set
        out["nutriments"] = {k: nutrients[ours] for k, ours in off.NUTRIMENTS.items() if ours in nutrients}
    for k in ("ingredients_text", "ingredients_text_de"):
        if isinstance(out.get(k), str):
            out[k] = out[k][:LONG_TEXT]
    for k in ("countries_tags",):
        out.pop(k, None)  # all Swiss here
    for key, kind, size in (
        ("image_front_small_url", "front", "200"),
        ("image_front_url", "front", "400"),
        ("image_ingredients_url", "ingredients", "400"),
        ("image_nutrition_url", "nutrition", "400"),
    ):
        if url := image_url(p, kind, size):
            out[key] = url
    out = {k: v for k, v in out.items() if v not in (None, "", [], {})}
    return out if off.parse(out) else None


def compress(data: bytes, zdict: bytes) -> bytes:
    c = zlib.compressobj(9, zlib.DEFLATED, 15, 9, zlib.Z_DEFAULT_STRATEGY, zdict)
    return c.compress(data) + c.flush()


def lines(src: str):
    if src == "-":
        yield from sys.stdin.buffer
    elif src.endswith(".gz"):
        with gzip.open(src, "rb") as f:
            yield from f
    else:
        with open(src, "rb") as f:
            yield from f


def build(src: str, dest: Path) -> int:
    tmp = dest.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    db = sqlite3.connect(tmp)
    db.execute("CREATE TABLE products (code TEXT PRIMARY KEY, data BLOB NOT NULL) WITHOUT ROWID")
    db.execute("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    db.execute("CREATE TABLE zdict (id INTEGER PRIMARY KEY, data BLOB NOT NULL)")
    rows: dict[str, bytes] = {}
    for line in lines(src):
        if COUNTRY.encode() not in line:
            continue
        try:
            p = json.loads(line)
        except ValueError:
            continue
        if out := slim(p):
            rows[p["code"]] = json.dumps(out, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()
    # Rows are small, so each is compressed against a shared dictionary: samples of the rows themselves.
    random.seed(0)
    zdict = b"".join(random.sample(list(rows.values()), min(len(rows), 3000)))[-32768:]
    db.execute("INSERT INTO zdict VALUES (1, ?)", (zdict,))
    db.executemany("INSERT INTO products VALUES (?, ?)", ((c, compress(rows[c], zdict)) for c in sorted(rows)))
    db.executemany(
        "INSERT INTO meta VALUES (?, ?)",
        [
            ("products", str(len(rows))),
            ("exported", datetime.now(UTC).date().isoformat()),
            ("source", "Open Food Facts, https://world.openfoodfacts.org"),
            ("licence", "Open Database License 1.0 (ODbL), contents: Database Contents License 1.0"),
        ],
    )
    db.commit()
    db.execute("VACUUM")
    db.close()
    tmp.replace(dest)
    return len(rows)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    n = build(sys.argv[1], Path(sys.argv[2]))
    print(f"{n} products -> {sys.argv[2]} ({Path(sys.argv[2]).stat().st_size / 1e6:.1f} MB)")
