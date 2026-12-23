"""Store manager rules shared by the endpoints (fooddex.api.stores, fooddex.api.where) and offline sync
(fooddex.api.sync): who owns an aisle, one aisle per category, a branch's own aisles, item placements
and the chains a brand is sold at."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from fooddex import services
from fooddex.errors import ApiError
from fooddex.models import Aisle, Brand, ItemPlacement, Store, StoreChain, StoreRule


def owner_filter(model, chain_id: int | None, store_id: int | None):
    return model.chain_id == chain_id if chain_id is not None else model.store_id == store_id


def check_owner(chain: StoreChain | None, store: Store | None) -> None:
    """Aisles belong to exactly one chain or one branch with its own aisles."""
    if (chain is None) == (store is None):
        raise ApiError(422, "invalid", "Give either chain_id or store_id")
    if store is not None and store.chain_id is not None and not store.own_aisles:
        raise ApiError(409, "inherits", "This branch uses its chain's aisles. Customise it first.")


def take_categories(s: Session, aisle: Aisle, categories: list[str]) -> None:
    """A category sits in one aisle per store: moving it here removes it from the others."""
    cats = list(dict.fromkeys(c.strip() for c in categories if c.strip()))
    others = select(Aisle).where(owner_filter(Aisle, aisle.chain_id, aisle.store_id))
    if aisle.id is not None:
        others = others.where(Aisle.id != aisle.id)
    for other in s.scalars(others):
        if other is not aisle and set(other.categories or []) & set(cats):
            other.categories = [c for c in other.categories if c not in cats]
    aisle.categories = cats


def take_tags(s: Session, aisle: Aisle, tags: list[str]) -> None:
    """Like categories, a tag sits in one aisle per store (any case): moving it here removes it from the others."""
    kept: list[str] = []
    keys: set[str] = set()
    for t in (t.strip() for t in tags):
        if t and t.casefold() not in keys:
            kept.append(t)
            keys.add(t.casefold())
    others = select(Aisle).where(owner_filter(Aisle, aisle.chain_id, aisle.store_id))
    if aisle.id is not None:
        others = others.where(Aisle.id != aisle.id)
    for other in s.scalars(others):
        if other is not aisle and any(t.casefold() in keys for t in other.tags or []):
            other.tags = [t for t in other.tags if t.casefold() not in keys]
    aisle.tags = kept


def order_items(aisle: Aisle, names: list[str]) -> None:
    """The items of an aisle in walking order, by name."""
    aisle.item_order = list(dict.fromkeys(k for n in names if (k := services.item_key(n))))


def add_aisle(
    s: Session,
    chain_id: int | None,
    store_id: int | None,
    name: str,
    categories: list[str],
    uid: str | None = None,
    tags: list[str] | None = None,
) -> Aisle:
    """A new aisle at the end of the walk."""
    last = s.scalars(select(Aisle.position).where(owner_filter(Aisle, chain_id, store_id))).all()
    a = Aisle(chain_id=chain_id, store_id=store_id, name=name, position=max(last, default=-1) + 1)
    if uid:
        a.uid = uid
    s.add(a)
    s.flush()
    take_categories(s, a, categories)
    take_tags(s, a, tags or [])
    return a


def order_aisles(aisles: list[Aisle]) -> None:
    """The new walking order. All aisles must belong to the same chain or branch."""
    if len({(a.chain_id, a.store_id) for a in aisles}) != 1:
        raise ApiError(422, "invalid", "Aisles from different stores")
    for pos, a in enumerate(aisles):
        a.position = pos


def customise(s: Session, st: Store, uids: list[str] | None = None) -> None:
    """Give a branch its own aisles, starting as a copy of the chain's. `uids` names the copies in walking
    order (a phone that did this offline already uses them)."""
    if st.own_aisles or st.chain_id is None:
        return
    for i, a in enumerate(services.store_aisles(s, st)):
        copy = Aisle(
            store_id=st.id,
            name=a.name,
            position=a.position,
            categories=list(a.categories or []),
            tags=list(a.tags or []),
            item_order=list(a.item_order or []),
        )
        if uids and i < len(uids):
            copy.uid = uids[i]
        s.add(copy)
    st.own_aisles = True


def inherit(s: Session, st: Store) -> None:
    """Back to the chain's aisles: the branch's own aisles are removed, its item placements kept."""
    if st.chain_id is None:
        raise ApiError(409, "no_chain", "This store has no chain to follow")
    for a in s.scalars(select(Aisle).where(Aisle.store_id == st.id)):
        s.delete(a)
    st.own_aisles = False


def place(
    s: Session, chain_id: int | None, store_id: int | None, item: str, aisle_name: str, uid: str | None = None
) -> tuple[ItemPlacement, bool]:
    """Put one item in an aisle for a chain or one branch. Returns the placement and whether it was there."""
    if (chain_id is None) == (store_id is None):
        raise ApiError(422, "invalid", "Give either chain_id or store_id")
    key = services.item_key(item)
    same = owner_filter(ItemPlacement, chain_id, store_id)
    p = s.scalar(select(ItemPlacement).where(same, ItemPlacement.item == key))
    if p:
        p.aisle_name = aisle_name
        return p, True
    p = ItemPlacement(chain_id=chain_id, store_id=store_id, item=key, aisle_name=aisle_name)
    if uid:
        p.uid = uid
    s.add(p)
    s.flush()
    return p, False


def set_brand_chains(s: Session, b: Brand, chain_ids: set[int]) -> None:
    """The chains a brand's products are sold at, as "only" rules; none means anywhere."""
    want = set(chain_ids)
    for r in s.scalars(select(StoreRule).where(StoreRule.brand_id == b.id, StoreRule.kind == "only")):
        if r.store_id is None and r.chain_id not in want:
            s.delete(r)
        else:
            want.discard(r.chain_id)  # type: ignore[arg-type]
    for cid in sorted(want):
        s.add(StoreRule(chain_id=cid, kind="only", brand_id=b.id))
