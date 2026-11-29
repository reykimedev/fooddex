"""Where something can be bought: brand rules, product overrides, "not here" at a branch, bought-at history.

By default everything is sold everywhere. Store rules (models.StoreRule) narrow that down:

- `only` at chains: a brand's products (Naturaplan: Coop), one product, an item type or an item name.
  The most specific subject wins: the entry's own "only at" chain, then the product's rules, then its brand's
  (unless the product is `sold_anywhere`), then the item type's, then the name's.
- `only` at a branch: the same, for one branch.
- `never` at a chain (alcohol at Migros, by Open Food Facts category) or at a branch ("never has it").
- `out_today` at a branch: not there on this trip, forgotten after OUT_TODAY_HOURS.

core/src/sync/availability.ts applies the same rules on the phone.
"""

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from sqlalchemy import event, func, inspect, select
from sqlalchemy.orm import Session

from fooddex.errors import ApiError
from fooddex.models import Brand, ItemType, ListEntry, Product, Purchase, Store, StoreChain, StoreRule

OUT_TODAY_HOURS = 12


def item_key(name: str) -> str:
    return " ".join(name.lower().split())


@dataclass
class Subject:
    """What an entry is, as far as store rules care."""

    product: Product | None
    type: ItemType | None
    item: str
    chain_id: int | None = None  # the entry's own "only at"
    tags: set[str] = field(default_factory=set)

    @classmethod
    def of_entry(cls, e: ListEntry) -> "Subject":
        product = e.product
        t = e.type
        return cls(product=product, type=t, item=item_key(e.name), chain_id=e.chain_id, tags=_tags(product, t))

    @classmethod
    def of(cls, product: Product | None, t: ItemType | None, name: str) -> "Subject":
        return cls(product=product, type=t, item=item_key(name), tags=_tags(product, t))


def _tags(product: Product | None, t: ItemType | None) -> set[str]:
    return set((product.off_categories if product else None) or []) | set((t.off_tags if t else None) or [])


def _matches(r: StoreRule, sub: Subject) -> str | None:
    """Which part of the subject a rule is about, or None."""
    if r.product_id is not None:
        return "product" if sub.product and sub.product.id == r.product_id else None
    if r.brand_id is not None:
        return "brand" if sub.product and sub.product.brand_id == r.brand_id else None
    if r.type_id is not None:
        return "type" if sub.type and sub.type.id == r.type_id else None
    if r.item is not None:
        return "item" if r.item == sub.item else None
    if r.off_tag is not None:
        return "tag" if r.off_tag in sub.tags else None
    return None


@dataclass
class Where:
    """Where a subject is sold: only these chains / branches (empty = anywhere), never these."""

    only_chains: set[int] = field(default_factory=set)
    only_stores: set[int] = field(default_factory=set)
    never_chains: set[int] = field(default_factory=set)
    never_stores: set[int] = field(default_factory=set)
    out_today: set[int] = field(default_factory=set)


def check_rule(r: StoreRule) -> None:
    """Exactly one place and one subject; `out_today` only at a branch."""
    if (r.chain_id is None) == (r.store_id is None):
        raise ApiError(422, "invalid", "Give either a chain or a branch")
    subjects = [r.brand_id, r.product_id, r.type_id, r.item, r.off_tag]
    if sum(x is not None for x in subjects) != 1:
        raise ApiError(422, "invalid", "Give exactly one of brand, product, type, item or category")
    if r.kind == "out_today" and r.store_id is None:
        raise ApiError(422, "invalid", "Out of stock today is for one branch")


def fresh(r: StoreRule, now: datetime | None = None) -> bool:
    created = r.created_at if r.created_at.tzinfo else r.created_at.replace(tzinfo=UTC)
    return (now or datetime.now(UTC)) - created < timedelta(hours=OUT_TODAY_HOURS)


def where(rules: list[StoreRule], sub: Subject, now: datetime | None = None) -> Where:
    w = Where()
    only: dict[str, tuple[set[int], set[int]]] = {}
    for r in rules:
        part = _matches(r, sub)
        if part is None:
            continue
        if r.kind == "only":
            chains, stores = only.setdefault(part, (set(), set()))
            (chains.add(r.chain_id) if r.chain_id is not None else stores.add(r.store_id))  # type: ignore[arg-type]
        elif r.kind == "never":
            (w.never_chains.add(r.chain_id) if r.chain_id is not None else w.never_stores.add(r.store_id))  # type: ignore[arg-type]
        elif r.kind == "out_today" and r.store_id is not None and fresh(r, now):
            w.out_today.add(r.store_id)
    if sub.chain_id is not None:
        w.only_chains = {sub.chain_id}
    else:
        # A product sold anywhere ignores its brand's and type's rules, but not its own.
        anywhere = sub.product is not None and sub.product.sold_anywhere
        for part in ["product"] if anywhere else ["product", "brand", "type", "item"]:
            if part in only and only[part][0]:
                w.only_chains = only[part][0]
                break
    for part in ("product", "type", "item"):
        if part in only and only[part][1]:
            w.only_stores = only[part][1]
            break
    return w


def verdict(w: Where, store: Store | None) -> str | None:
    """None when it can be bought at `store`; else elsewhere | never_here | out_today."""
    if store is None:
        return None
    if store.id in w.out_today:
        return "out_today"
    if store.id in w.never_stores or (store.chain_id is not None and store.chain_id in w.never_chains):
        return "never_here"
    if (w.only_chains or w.only_stores) and store.id not in w.only_stores and store.chain_id not in w.only_chains:
        return "elsewhere"
    return None


def all_rules(s: Session) -> list[StoreRule]:
    return list(s.scalars(select(StoreRule)))


def only_names(s: Session, w: Where) -> list[str]:
    """ "Coop", "Migros Bahnhof": where an item sold elsewhere can be had."""
    names = [c.name for c in s.scalars(select(StoreChain).where(StoreChain.id.in_(w.only_chains)))]
    names += [store_label(st) for st in s.scalars(select(Store).where(Store.id.in_(w.only_stores)))]
    return sorted(names, key=str.lower)


def store_label(st: Store) -> str:
    return f"{st.chain.name} {st.name}" if st.chain else st.name


# Brands


def brand_for(s: Session, product: Product) -> Brand | None:
    """The product's brand by Open Food Facts tag, else by name; made when it is new."""
    tags = [t for t in (product.off_data or {}).get("brands_tags") or [] if isinstance(t, str)]
    for tag in tags:
        b = s.scalar(select(Brand).where(Brand.off_tag == tag))
        if b:
            return b
    name = (product.brand or "").strip()
    if not name:
        return None
    b = s.scalar(select(Brand).where(func.lower(Brand.name) == name.lower()))
    if b:
        if b.off_tag is None and tags:
            b.off_tag = tags[0]
        return b
    b = next((o for o in s.new if isinstance(o, Brand) and o.name.lower() == name.lower()), None)
    if b is None:
        b = Brand(name=name[:120], off_tag=tags[0] if tags else None)
        s.add(b)
    return b


@event.listens_for(Session, "before_flush", insert=True)
def _link_brands(session: Session, _ctx, _instances) -> None:
    """A product new or with a changed brand (typed or from Open Food Facts) gets its Brand row.

    Runs before sync stamps the flush, so a brand made here syncs like any other change.
    """
    products = [o for o in list(session.new) + list(session.dirty) if isinstance(o, Product)]
    with session.no_autoflush:
        for p in products:
            state = inspect(p)
            if not state.pending and not (
                state.attrs.brand.history.has_changes() or state.attrs.off_data.history.has_changes()
            ):
                continue
            p.brand_ref = brand_for(session, p)


# Bought-at history


def record_purchase(s: Session, e: ListEntry, store: Store) -> None:
    s.add(Purchase(store_id=store.id, product_id=e.product_id, type_id=e.type_id, item=item_key(e.name)))


def suggestions(s: Session, e: ListEntry, here: Store | None = None, limit: int = 6) -> dict:
    """Where to get an entry: branches it was bought at (latest first), the chains its rules name,
    and chains Open Food Facts users saw it at. Branches that never have it are left out."""
    sub = Subject.of_entry(e)
    w = where(all_rules(s), sub)
    same = Purchase.item == sub.item
    if e.type_id is not None:
        same = same | (Purchase.type_id == e.type_id)
    if e.product_id is not None:
        same = same | (Purchase.product_id == e.product_id)
    rows = s.execute(
        select(Purchase.store_id, func.max(Purchase.bought_at), func.count(Purchase.id))
        .where(same)
        .group_by(Purchase.store_id)
        .order_by(func.max(Purchase.bought_at).desc())
    ).all()
    bought = []
    for store_id, last, count in rows:
        st = s.get(Store, store_id)
        if st is None or verdict(w, st) is not None or (here and st.id == here.id):
            continue
        bought.append({"store_id": st.id, "label": store_label(st), "last": last.isoformat(), "times": count})
    chains = [
        {"chain_id": c.id, "name": c.name, "website": c.website}
        for c in s.scalars(select(StoreChain).where(StoreChain.id.in_(w.only_chains)).order_by(StoreChain.name))
    ]
    seen: list[str] = []
    if e.product is not None:
        tags = {t.removeprefix("en:").replace("-", " ") for t in (e.product.off_data or {}).get("stores_tags") or []}
        for c in s.scalars(select(StoreChain).order_by(StoreChain.name)):
            if c.name.lower() in tags and c.id not in w.only_chains and c.id not in w.never_chains:
                seen.append(c.name)
    return {"bought": bought[:limit], "chains": chains, "seen_at": seen}
