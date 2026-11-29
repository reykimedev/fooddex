"""Open Food Facts products built into Fooddex, so a scan finds them without the network.

off_ch.db holds the products Open Food Facts lists as sold in Switzerland, cut to the fields
`off.FIELDS` asks the API for: one row per barcode, the product as JSON, zlib-compressed against a
shared dictionary. `scripts/off_builtin.py` builds it from the Open Food Facts dump.

Data: Open Food Facts contributors, Open Database License (ODbL 1.0,
https://opendatacommons.org/licenses/odbl/1-0/); see OFF_DATA.md beside this file.
"""

import json
import sqlite3
import threading
import zlib
from pathlib import Path

from fooddex import off

PATH = Path(__file__).parent / "off_ch.db"
_local = threading.local()


def _db(path: Path | None) -> sqlite3.Connection | None:
    path = path or PATH
    if not path.is_file():
        return None
    conns = getattr(_local, "conns", None)
    if conns is None:
        conns = _local.conns = {}
    if path not in conns:
        conns[path] = sqlite3.connect(f"file:{path}?mode=ro&immutable=1", uri=True, check_same_thread=False)
    return conns[path]


def raw(barcode: str, path: Path | None = None) -> dict | None:
    """The stored Open Food Facts product for a barcode, as the API would send it."""
    db = _db(path)
    if db is None:
        return None
    row = db.execute("SELECT data FROM products WHERE code = ?", (barcode,)).fetchone()
    if not row:
        return None
    zdict = db.execute("SELECT data FROM zdict WHERE id = 1").fetchone()[0]
    d = zlib.decompressobj(15, zdict)
    return json.loads(d.decompress(row[0]) + d.flush())


def lookup(barcode: str, path: Path | None = None) -> dict | None:
    """Like `off.lookup`, from the built-in data. None when the barcode is not in it (or no data shipped)."""
    p = raw(barcode, path)
    return off.parse(p) if p else None


def info(path: Path | None = None) -> dict:
    """When the data was taken from Open Food Facts and how many products it has."""
    db = _db(path)
    if db is None:
        return {"products": 0, "exported": None}
    meta = dict(db.execute("SELECT key, value FROM meta").fetchall())
    return {"products": int(meta.get("products", 0)), "exported": meta.get("exported")}
