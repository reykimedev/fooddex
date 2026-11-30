"""The Swiss chains and brands every household starts with (stores_ch.json, brands_ch.json).

Chains: Migros, Coop, Denner, Aldi, Lidl, ... with a starting aisle order, their website, and the
Open Food Facts categories they don't sell (alcohol at Migros). Brands: own brands sold only at some
chains (Naturaplan: Coop).

Once added they are the household's: rename, change or delete them. Each built-in part is added once,
recorded in builtin_chains_seen ("migros", "web:migros", "rules:migros", "brand:naturaplan"), so a
deletion sticks and an update only adds what a household never had. A chain or brand the household
already made under the same name becomes the built-in instead of getting a second copy.
"""

import json
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from fooddex.models import Aisle, Brand, BuiltinChainSeen, StoreChain, StoreRule

_HERE = Path(__file__).parent
CHAINS: list[dict] = json.loads((_HERE / "stores_ch.json").read_text(encoding="utf-8"))["chains"]
BRANDS: list[dict] = json.loads((_HERE / "brands_ch.json").read_text(encoding="utf-8"))["brands"]


def restore_builtin_chains(s: Session) -> int:
    """Add back the built-in chains and brands the household deleted (or never got). Returns chains added."""
    have = set(s.scalars(select(StoreChain.builtin_key).where(StoreChain.builtin_key.is_not(None))))
    brands = set(s.scalars(select(Brand.builtin_key).where(Brand.builtin_key.is_not(None))))
    names = {n.lower() for n in s.scalars(select(StoreChain.name))}
    forget: set[str] = set()
    for item in CHAINS:
        if item["key"] not in have and item["name"].lower() not in names:
            forget |= {item["key"], f"web:{item['key']}", f"rules:{item['key']}"}
    for item in BRANDS:
        if item["key"] not in brands:
            forget.add(f"brand:{item['key']}")
    for row in s.scalars(select(BuiltinChainSeen).where(BuiltinChainSeen.key.in_(forget))):
        s.delete(row)
    s.flush()
    return sync_builtin_chains(s)


def sync_builtin_chains(s: Session) -> int:
    """Add the built-in chains and brands this household never had. Returns how many chains were added."""
    seen = set(s.scalars(select(BuiltinChainSeen.key)))

    def first_time(key: str) -> bool:
        if key in seen:
            return False
        seen.add(key)
        s.add(BuiltinChainSeen(key=key))
        return True

    added = 0
    for item in CHAINS:
        key = item["key"]
        if first_time(key):
            same = s.scalar(select(StoreChain).where(func.lower(StoreChain.name) == item["name"].lower()))
            if same is not None:
                if same.builtin_key is None:
                    same.builtin_key = key
                    same.kind = item["kind"]
            else:
                chain = StoreChain(name=item["name"], colour=item["colour"], kind=item["kind"], builtin_key=key)
                s.add(chain)
                s.flush()
                for k, (name, categories) in enumerate(item["aisles"]):
                    s.add(Aisle(chain_id=chain.id, name=name, position=k, categories=categories))
                added += 1
        chain = s.scalar(select(StoreChain).where(StoreChain.builtin_key == key))
        if chain is None:
            continue
        if item.get("website") and first_time(f"web:{key}") and not chain.website:
            chain.website = item["website"]
        if item.get("not_sold") and first_time(f"rules:{key}"):
            for tag in item["not_sold"]:
                s.add(StoreRule(chain_id=chain.id, kind="never", off_tag=tag))
    s.flush()
    by_key = {c.builtin_key: c for c in s.scalars(select(StoreChain).where(StoreChain.builtin_key.is_not(None)))}
    for item in BRANDS:
        if not first_time(f"brand:{item['key']}"):
            continue
        brand = s.scalar(select(Brand).where(Brand.off_tag == item["off_tag"])) or s.scalar(
            select(Brand).where(func.lower(Brand.name) == item["name"].lower())
        )
        if brand is None:
            brand = Brand(name=item["name"], off_tag=item["off_tag"], builtin_key=item["key"])
            s.add(brand)
            s.flush()
        elif brand.builtin_key is None:
            brand.builtin_key = item["key"]
            brand.off_tag = brand.off_tag or item["off_tag"]
        for ck in item["chains"]:
            if (chain := by_key.get(ck)) is not None:
                s.add(StoreRule(chain_id=chain.id, kind="only", brand_id=brand.id))
    s.flush()
    return added
