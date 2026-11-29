"""The Swiss chains every household starts with: Migros, Coop, Denner, Aldi, Lidl, ... (stores_ch.json).

They are ordinary chains once added: rename them, change their aisles, add branches or delete them.
Each built-in is added once. Deleting one sticks, and an update only adds the built-ins a household
has never had. A chain the household already made under the same name becomes that built-in instead
of getting a second copy, and keeps its own aisles.
"""

import json
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from fooddex.models import Aisle, BuiltinChainSeen, StoreChain

CHAINS: list[dict] = json.loads((Path(__file__).parent / "stores_ch.json").read_text(encoding="utf-8"))["chains"]


def sync_builtin_chains(s: Session) -> int:
    """Add the built-in chains this household never had. Returns how many were added."""
    seen = set(s.scalars(select(BuiltinChainSeen.key)))
    added = 0
    for item in CHAINS:
        key = item["key"]
        if key in seen:
            continue
        s.add(BuiltinChainSeen(key=key))
        same = s.scalar(select(StoreChain).where(func.lower(StoreChain.name) == item["name"].lower()))
        if same is not None:
            if same.builtin_key is None:
                same.builtin_key = key
                same.kind = item["kind"]
            continue
        chain = StoreChain(name=item["name"], colour=item["colour"], kind=item["kind"], builtin_key=key)
        s.add(chain)
        s.flush()
        for k, (name, categories) in enumerate(item["aisles"]):
            s.add(Aisle(chain_id=chain.id, name=name, position=k, categories=categories))
        added += 1
    s.flush()
    return added
