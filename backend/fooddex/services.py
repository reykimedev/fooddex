"""Rules that span tables: using things up, restocking, item types, sorting a list for a store."""

import re
from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session, object_session

from fooddex import availability as av
from fooddex import due as due_score
from fooddex import history, opened, similar_item, well_rated
from fooddex.errors import ApiError
from fooddex.models import Aisle, Category, ItemPlacement, ItemType, ListEntry, Product, ShoppingList, StockItem, Store
from fooddex.off import SHOWN_LABELS, form_category


def default_list(s: Session) -> ShoppingList:
    sl = s.scalars(select(ShoppingList).order_by(ShoppingList.position, ShoppingList.id)).first()
    if sl is None:
        sl = ShoppingList(name="Groceries", position=0)
        s.add(sl)
        s.flush()
    return sl


def in_stock(s: Session, product_id: int) -> float:
    total = s.scalar(select(func.coalesce(func.sum(StockItem.quantity), 0)).where(StockItem.product_id == product_id))
    return float(total or 0)


def type_in_stock(s: Session, type_id: int) -> float:
    """Every product of the type together: 1 whole milk and 1 UHT milk are 2 milk."""
    total = s.scalar(
        select(func.coalesce(func.sum(StockItem.quantity), 0))
        .join(Product, StockItem.product_id == Product.id)
        .where(Product.type_id == type_id)
    )
    return float(total or 0)


def add_stock(
    s: Session,
    product_id: int,
    place_id: int,
    quantity: float,
    unit: str,
    expires_on: date | None,
    uid: str | None = None,
    package_amount: float | None = None,
    package_unit: str | None = None,
    fill_percent: int | None = None,
) -> tuple[StockItem, bool]:
    """Scan and add: the same product, place, unit, expiry and package size tops up the batch.

    Returns (batch, topped up). Without a size the product's package size is used. Topping up keeps the
    batch's fill level, since the open package is still open. Bringing it home ticks off the open list
    entries it answers (see `tick_bought`).
    """
    product = s.get(Product, product_id)
    if package_amount is None and product is not None:
        package_amount, package_unit = product.package_amount, product.package_unit
    if package_amount is None:
        package_unit = None
    item = s.scalar(
        select(StockItem).where(
            StockItem.product_id == product_id,
            StockItem.place_id == place_id,
            StockItem.expires_on.is_(None) if expires_on is None else StockItem.expires_on == expires_on,
            StockItem.unit == unit,
            StockItem.package_amount.is_(None)
            if package_amount is None
            else StockItem.package_amount == package_amount,
            StockItem.package_unit.is_(None) if package_unit is None else StockItem.package_unit == package_unit,
        )
    )
    if item is None:
        # A used-up row of the same thing here (left at 0) is filled again rather than kept beside the new one.
        item = s.scalar(
            select(StockItem).where(
                StockItem.product_id == product_id,
                StockItem.place_id == place_id,
                StockItem.unit == unit,
                StockItem.quantity <= 0,
            )
        )
        if item is not None:
            item.expires_on = expires_on
            item.package_amount, item.package_unit = package_amount, package_unit
            item.fill_percent = fill_percent
    if item:
        item.quantity += quantity
    else:
        item = StockItem(
            product_id=product_id,
            place_id=place_id,
            quantity=quantity,
            unit=unit,
            expires_on=expires_on,
            package_amount=package_amount,
            package_unit=package_unit,
            fill_percent=fill_percent,
        )
        if uid:
            item.uid = uid
        s.add(item)
    s.flush()
    if product:
        tick_bought(s, product)
        history.added(s, product)
    return item, item.uid != uid if uid else False


def update_stock(item: StockItem, fields: dict) -> None:
    """Set package size, fill level and opened-on. Clearing the amount clears the unit too.

    A fill level below full means the package is open: it counts as opened today unless a date is given.
    """
    for k, v in fields.items():
        setattr(item, k, v)
    if "opened_on" not in fields and item.opened_on is None and (item.fill_percent or 100) < 100:
        item.opened_on = date.today()
    if item.package_amount is None:
        item.package_unit = None


def same_thing(a: StockItem, b: StockItem) -> bool:
    """Two batches of the same thing: one product, or two products of one item type (two paprika brands)."""
    if a.product_id == b.product_id:
        return True
    return a.product.type_id is not None and a.product.type_id == b.product.type_id


def open_twice(s: Session) -> list[list[StockItem]]:
    """The same thing open more than once (two open paprika jars), in one place or in different ones."""
    groups: dict[tuple[str, int], list[StockItem]] = {}
    for item in s.scalars(
        select(StockItem).where(StockItem.fill_percent.is_not(None)).order_by(StockItem.fill_percent)
    ):
        tid = item.product.type_id
        key = ("type", tid) if tid is not None else ("product", item.product_id)
        groups.setdefault(key, []).append(item)
    return [g for g in groups.values() if len(g) > 1]


def check_merge(into: StockItem, source: StockItem) -> None:
    if into.id == source.id or not same_thing(into, source):
        raise ApiError(422, "not_same", "Only two batches of the same thing can be merged.")
    if into.fill_percent is None or source.fill_percent is None:
        raise ApiError(422, "not_open", "Both need a fill level to be merged.")


def merge_open(s: Session, into: StockItem, source: StockItem, entry_uid: str | None = None) -> ListEntry | None:
    """Pour the open package of `source` into the open one of `into`.

    What fits goes in (at most full); what doesn't stays in the source. An emptied source package is used up,
    so the usual list rules run. Returns a list entry if that put something on the list.
    """
    total = (into.fill_percent or 0) + (source.fill_percent or 0)
    if total < 100:
        into.fill_percent = total
    else:
        into.fill_percent = None  # full
        if total > 100:
            source.fill_percent = total - 100
            return None
    _, added = use(s, source, min(1, source.quantity), entry_uid)
    if source.quantity <= 0:
        s.delete(source)  # poured into the other one: nothing of it is left to keep
        s.flush()
    return added


def tick_bought(s: Session, product: Product) -> list[ListEntry]:
    """Open entries this product answers: its own, and its type's unless they ask for another product."""
    answers = ListEntry.product_id == product.id
    if product.type_id:
        answers = answers | (
            (ListEntry.type_id == product.type_id)
            & (ListEntry.product_id.is_(None) | (ListEntry.product_id == product.id))
        )
    entries = list(s.scalars(select(ListEntry).where(ListEntry.done.is_(False), answers)))
    for e in entries:
        e.done = True
    s.flush()
    return entries


def put_on_list(s: Session, product: Product, reason: str, uid: str | None = None) -> ListEntry | None:
    """Add the product to its list unless an open entry for it is already there."""
    list_id = product.list_id or default_list(s).id
    open_entry = s.scalar(
        select(ListEntry).where(
            ListEntry.list_id == list_id, ListEntry.product_id == product.id, ListEntry.done.is_(False)
        )
    )
    if open_entry:
        return None
    e = ListEntry(
        list_id=list_id,
        product_id=product.id,
        name=product.name,
        category=product.category,
        form=product.form,
        labels=shown_labels(product.labels),
        reason=reason,
    )
    if uid:
        e.uid = uid
    s.add(e)
    s.flush()
    return e


def put_type_on_list(
    s: Session, t: ItemType, reason: str, product: Product | None = None, uid: str | None = None
) -> ListEntry | None:
    """One open entry per type ("Milk"). `product` is the exact one wanted; None means the usual one or any.

    When the type is already on the list, a wanted product is added to that entry instead of a second line.
    """
    list_id = t.list_id or default_list(s).id
    open_entry = s.scalar(
        select(ListEntry).where(ListEntry.list_id == list_id, ListEntry.type_id == t.id, ListEntry.done.is_(False))
    )
    if open_entry:
        if product and open_entry.product_id is None:
            open_entry.product_id = product.id
            open_entry.form = open_entry.form or product.form
            open_entry.labels = open_entry.labels or shown_labels(product.labels)
        return None
    linked = product or preferred_product(s, t)
    e = ListEntry(
        list_id=list_id,
        type_id=t.id,
        product_id=linked.id if linked else None,
        name=type_name(t),
        category=t.category,
        form=(linked.form if linked else None) or t.form,
        labels=shown_labels(linked.labels) if linked else [],
        reason=reason,
    )
    if uid:
        e.uid = uid
    s.add(e)
    listed(t)
    s.flush()
    return e


def preferred_product(s: Session, t: ItemType) -> Product | None:
    """The product a new entry for the type links to: the usual one, else the best-rated one (never a never-buy one)."""
    usual = s.get(Product, t.preferred_product_id) if t.preferred_product_id else None
    if usual and not well_rated.never_buy(s, usual.id):
        return usual
    return well_rated.best_of_type(s, t)


def suggest_listing(s: Session, product: Product, left: float, added: ListEntry | None) -> dict | None:
    """The last one of a well-rated product is gone but no rule put it on the list: offer to.

    Not when something is already on the list for it (its own entry, or its type's).
    """
    if left > 0 or added is not None or on_list(s, product):
        return None
    avg = well_rated.rating(s, product)
    return {"product_id": product.id, "stars": round(avg, 1)} if avg is not None else None


def _level(batches: list[StockItem]) -> float:
    """How much is left in packages, an open one counted by how full it is: 1 full and 1 at 30 % is 1.3."""
    return sum(b.quantity for b in batches) - sum(
        (100 - b.fill_percent) / 100 for b in batches if b.fill_percent is not None and b.quantity > 0
    )


def product_level(s: Session, product_id: int) -> float:
    return _level(list(s.scalars(select(StockItem).where(StockItem.product_id == product_id))))


def type_level(s: Session, type_id: int) -> float:
    """Every product of the type together, open ones by their fill level (see `_level`)."""
    q = select(StockItem).join(Product, StockItem.product_id == Product.id).where(Product.type_id == type_id)
    return _level(list(s.scalars(q)))


def _rule(auto_list: bool, min_stock: float, left: float, min_fill: int = 0, level: float | None = None) -> str | None:
    """Why it goes on the list, if it does: the last one is gone, the minimum count is reached, or the
    open one is down to the fill level ("below 20 %": the last bottle is a fifth full, #92)."""
    if not auto_list:
        return None
    if left <= 0:
        return "used_up"
    if min_stock and left <= min_stock:
        return "restock"
    if min_fill and level is not None and level <= min_fill / 100:
        return "restock"
    return None


def use(s: Session, item: StockItem, amount: float, entry_uid: str | None = None) -> tuple[float, ListEntry | None]:
    """Take `amount` from a batch. When the product runs out (or hits its minimum) it goes on the list.

    A typed product has two rules: the type's ("2 milk of any kind", all its products count) and its own
    ("this exact mayo"). Either one puts the type on the list; the product's own rule links that product.
    """
    product = item.product
    item.quantity = max(0, round(item.quantity - amount, 3))
    if item.quantity <= 0:
        # Used up, but still where it lives: the row stays at 0 until someone removes it.
        item.fill_percent = None
        item.opened_on = None
    elif item.fill_percent is not None and amount >= 1:
        item.fill_percent = None  # the open one is used up, the next is full
    s.flush()
    return restock(s, product, entry_uid)


def restock(s: Session, product: Product, entry_uid: str | None = None) -> tuple[float, ListEntry | None]:
    """After stock went down (used, or the open one got emptier): the list rules, as in `use`.

    Returns (left, the entry it added). Nothing is added twice: an open entry for it stays the only one.
    """
    left = in_stock(s, product.id)
    t = product.type
    if t is None or t.hidden:
        reason = _rule(product.auto_list, product.min_stock, left, product.min_fill, product_level(s, product.id))
        return left, put_on_list(s, product, reason, entry_uid) if reason else None
    added = None
    if reason := _rule(t.auto_list, t.min_stock, type_in_stock(s, t.id), t.min_fill, type_level(s, t.id)):
        added = put_type_on_list(s, t, reason, uid=entry_uid)
    if reason := _rule(product.auto_list, product.min_stock, left, product.min_fill, product_level(s, product.id)):
        added = put_type_on_list(s, t, reason, product, entry_uid if added is None else None) or added
    return left, added


# Item types


def type_name(t: ItemType, lang: str = "de") -> str:
    return t.name_de if lang == "de" else t.name_en


def type_by_name(s: Session, name: str) -> ItemType | None:
    """A typed "Milch" or "milk" names the Milk type (German or English, any case)."""
    key = item_key(name)
    other = None  # an item that has it as another name ("Tomato sauce" for Pasta sauce) comes after a real name
    for t in s.scalars(select(ItemType).where(ItemType.hidden.is_(False))):
        if key in (item_key(t.name_de), item_key(t.name_en)):
            return t
        if other is None and key in (item_key(a) for a in t.aliases or []):
            other = t
    return other


def suggest_type(
    s: Session, off_categories: list[str], name: str = "", exclude_product: int | None = None
) -> ItemType | None:
    """The type a new product most likely belongs to. First hit wins:

    1. Open Food Facts categories: the products the household already put in a type, and each type's own
       tags. The deepest shared category wins ("en:uht-milks" before "en:milks" before "en:dairies"), so
       a catch-all like "Other dairy" only gets what nothing more specific covers. At the same depth,
       what the household did before wins over the catalog.
    2. A type name in the product name ("Thomy Mayonnaise" -> Mayonnaise).
    """
    types = {t.id: t for t in s.scalars(select(ItemType).where(ItemType.hidden.is_(False)))}
    if not types:
        return None
    depth = {tag: i for i, tag in enumerate(off_categories)}  # Open Food Facts lists general to specific
    # (depth, learned first, type): the deepest category wins; at the same depth, what the household did.
    best: tuple[int, int, ItemType] | None = None
    q = select(Product.type_id, Product.off_categories).where(Product.type_id.is_not(None))
    if exclude_product:
        q = q.where(Product.id != exclude_product)
    candidates = [(1, types.get(tid), cats) for tid, cats in s.execute(q)]
    candidates += [(0, t, t.off_tags) for t in types.values()]
    for learned, t, tags in candidates:
        shared = [depth[c] for c in tags or [] if c in depth]
        if t and shared and (best is None or (max(shared), learned) > best[:2]):
            best = (max(shared), learned, t)
    if best:
        return best[2]
    return type_in_name(list(types.values()), name)


def type_in_name(types: list[ItemType], name: str) -> ItemType | None:
    """The longest type name found as a word, or the end of a compound ("Vollmilch" -> Milch), in `name`."""
    words = re.split(r"[^\w]+", name.lower())
    found: tuple[int, ItemType] | None = None
    for t in types:
        for n in {item_key(t.name_de), item_key(t.name_en)}:
            if len(n) < 3:
                continue
            hit = n in words if " " not in n else n in item_key(name)
            hit = hit or (len(n) >= 4 and any(w.endswith(n) for w in words))
            if hit and (found is None or len(n) > found[0]):
                found = (len(n), t)
    return found[1] if found else None


def set_type(p: Product, type_id: int | None, keep: set[str] | frozenset[str] = frozenset()) -> None:
    """Putting a product into a type hands restocking to the type: its own rule stays off until set.

    `keep` names the rule fields the caller sets in the same request, so they are not switched off.
    """
    if type_id and p.type_id is None:
        own_minimum = "min_stock" in keep and p.min_stock > 0  # "keep 1 of this one" is a rule of its own
        if "auto_list" not in keep and not own_minimum:
            p.auto_list = False
        if "min_stock" not in keep:
            p.min_stock = 0
    p.type_id = type_id


def edit_type(t: ItemType, fields: dict, nullable: tuple[str, ...] = ("subcategory", "icon", "colour", "form")) -> None:
    """Writes the sent fields. A starter item whose names, icon or the like change is marked customised,
    so catalog updates leave it alone (see fooddex.catalog.sync_catalog).
    """
    from fooddex.catalog import CATALOG_FIELDS

    if fields.get("subcategory") and "category" not in fields and (s := object_session(t)) is not None:
        child = s.scalar(select(Category).where(Category.key == fields["subcategory"]))
        if child is not None and child.parent:
            fields = {"category": child.parent, **fields}  # a sub-category of another category moves the item there
    for k, v in fields.items():
        if v is None and k not in nullable:
            continue
        if k in CATALOG_FIELDS and getattr(t, k) != v and t.key:
            t.customised = True
        if k == "category" and v != t.category:
            move_type(t, v)
        setattr(t, k, v)


def move_type(t: ItemType, category: str) -> None:
    """An item's products and its open list entries are in the item's category: they move with it."""
    for p in t.products:
        p.category = category
    if (s := object_session(t)) is not None and t.id is not None:
        with s.no_autoflush:
            for e in s.scalars(select(ListEntry).where(ListEntry.type_id == t.id, ListEntry.done.is_(False))):
                e.category = category


def follow_type_category(s: Session, p: Product, category_sent: bool) -> None:
    """One category per item: a product in an item takes the item's, and a category set on such a
    product moves the whole item (its other products too). Products without an item keep their own.
    """
    if p.type_id is None:
        return
    t = s.get(ItemType, p.type_id)
    if t is None:
        return
    if category_sent and p.category != t.category:
        edit_type(t, {"category": p.category})
    else:
        p.category = t.category


def listed(t: ItemType | None) -> None:
    """Counts a new list entry for the type (ranking the household's own items for the catalog)."""
    if t is not None:
        t.times_listed = (t.times_listed or 0) + 1


def shown_labels(labels: list[str] | None) -> list[str]:
    """The labels a list entry carries over from its product: the ones the apps show (organic, vegan, ...)."""
    return [t for t in labels or [] if t in SHOWN_LABELS]


def entry_type(
    s: Session, name: str, type_id: int | None, category: str = "Other", create: bool = True, uid: str | None = None
) -> ItemType | None:
    """The type a new list entry names: the one asked for, or the one its name matches ("Milch").

    A name no type has yet becomes the household's own item (`create`), so it can be picked again later.
    """
    if type_id is not None:
        return s.get(ItemType, type_id)
    if t := type_by_name(s, name):
        return t
    if not create:
        return None
    name = " ".join(name.split())[:80]
    t = ItemType(name_de=name, name_en=name, category=category)
    if uid:
        t.uid = uid
    s.add(t)
    s.flush()
    if category == "Other":
        similar_item.place(s, t)
    return t


def used_up(s: Session) -> list[StockItem]:
    """Rows left at 0 in their place, for things there is none of anywhere."""
    rows = s.scalars(select(StockItem).where(StockItem.quantity <= 0).order_by(StockItem.id.desc()))
    seen: set[int] = set()
    out = []
    for r in rows:
        if r.product_id not in seen and in_stock(s, r.product_id) <= 0:
            seen.add(r.product_id)
            out.append(r)
    return out


def on_list(s: Session, product: Product) -> bool:
    """An open list entry for this product, or for its item type."""
    answers = ListEntry.product_id == product.id
    if product.type_id:
        answers = answers | (ListEntry.type_id == product.type_id)
    return s.scalar(select(ListEntry.id).where(ListEntry.done.is_(False), answers).limit(1)) is not None


def type_on_list(s: Session, t: ItemType) -> bool:
    """An open list entry for this item (or with its name, typed before items existed), or for one of its products."""
    names = {t.name_de.lower(), t.name_en.lower()}
    answers = (ListEntry.type_id == t.id) | func.lower(ListEntry.name).in_(names)
    if ids := [p.id for p in t.products]:
        answers = answers | ListEntry.product_id.in_(ids)
    return s.scalar(select(ListEntry.id).where(ListEntry.done.is_(False), answers).limit(1)) is not None


def favourites(s: Session) -> list[dict]:
    """Starred items and products for Home and the list: how many are at home and whether one is on a list."""
    out: list[dict] = []
    for t in s.scalars(select(ItemType).where(ItemType.favourite.is_(True), ItemType.hidden.is_(False))):
        out.append(
            {
                "kind": "type",
                "id": t.id,
                "name_de": t.name_de,
                "name_en": t.name_en,
                "brand": None,
                "category": t.category,
                "icon": t.icon,
                "colour": t.colour,
                "unit": t.unit,
                "in_stock": type_in_stock(s, t.id),
                "on_list": type_on_list(s, t),
            }
        )
    for p in s.scalars(select(Product).where(Product.favourite.is_(True))):
        out.append(
            {
                "kind": "product",
                "id": p.id,
                "name_de": p.name,
                "name_en": p.name,
                "brand": p.brand,
                "category": p.category,
                "icon": p.icon,
                "colour": p.colour,
                "unit": None,
                "in_stock": sum(i.quantity for i in p.stock),
                "on_list": on_list(s, p),
            }
        )
    return sorted(out, key=lambda f: f["name_en"].lower())


def use_soon(s: Session, days: int, today: date | None = None) -> list[StockItem]:
    """Batches to use within `days` (best-before or the opened countdown), most urgent first (fooddex.due)."""
    limit = (today or date.today()) + timedelta(days=days)
    q = select(StockItem).where(
        (StockItem.expires_on.is_not(None) | StockItem.opened_on.is_not(None)), StockItem.quantity > 0
    )
    due = [i for i in s.scalars(q) if (d := opened.use_by(i)) is not None and d <= limit]
    return due_score.rank(due, today)


def store_aisles(s: Session, store: Store) -> list[Aisle]:
    """The aisles a branch walks: its own when it has them, otherwise its chain's."""
    if store.own_aisles or store.chain_id is None:
        q = select(Aisle).where(Aisle.store_id == store.id)
    else:
        q = select(Aisle).where(Aisle.chain_id == store.chain_id)
    return list(s.scalars(q.order_by(Aisle.position, Aisle.id)))


def store_placements(s: Session, store: Store) -> dict[str, str]:
    """Item name -> aisle name. The branch's own placements win over its chain's."""
    out: dict[str, str] = {}
    if store.chain_id is not None:
        for p in s.scalars(select(ItemPlacement).where(ItemPlacement.chain_id == store.chain_id)):
            out[p.item] = p.aisle_name
    for p in s.scalars(select(ItemPlacement).where(ItemPlacement.store_id == store.id)):
        out[p.item] = p.aisle_name
    return out


def item_key(name: str) -> str:
    return " ".join(name.lower().split())


def item_keys(name: str, item: ItemType | None) -> list[str]:
    """What an entry can be placed or ordered by at a store: its own name, then its item's in both languages."""
    return [item_key(name), *(item_key(n) for n in (item.name_de, item.name_en))] if item else [item_key(name)]


def tag_index(aisles: list[Aisle]) -> dict[str, Aisle]:
    """Tag (any case) -> the aisle holding it, the first in walking order."""
    out: dict[str, Aisle] = {}
    for a in aisles:
        for t in a.tags or []:
            out.setdefault(t.casefold(), a)
    return out


def aisle_for(
    name: str,
    category: str,
    form: str | None,
    tags: list[str] | None,
    by_name: dict[str, Aisle],
    by_category: dict[str, Aisle],
    by_tag: dict[str, Aisle],
    placements: dict[str, str],
    item: ItemType | None = None,
) -> Aisle | None:
    """Where an item sits at a store: its own placement, then the frozen or tinned aisle, then an aisle holding
    one of its item's tags (#270), then its sub-category's aisle, then its category's. The phone sorts the
    same way (sync/sorting.ts)."""
    # Frozen fish is not the Fish that was placed at the counter: the item's place counts for its usual form.
    same = item if item is not None and (form or None) == (item.form or None) else None
    placed = next((p for k in item_keys(name, same) if (p := placements.get(k))), None)
    subcategory = item.subcategory if item else None
    if placed and (a := by_name.get(placed.lower())):
        return a
    kept = form_category(form, category)
    if kept:
        # Tinned tuna: the aisle for tinned fish before the one for tins.
        fits = subcategory if (subcategory or "").startswith(f"{kept}/") else None
        if a := by_category.get(fits or "") or by_category.get(kept):
            return a
    for t in tags or []:
        if a := by_tag.get(t.casefold()):
            return a
    if not kept and subcategory and (a := by_category.get(subcategory)):
        return a
    return by_category.get(kept or category)


def aisle_tags(t: ItemType | None) -> list[str]:
    """The tags an aisle can hold an item by: the household's own, then the starter ones, by either name."""
    if t is None:
        return []
    return [*(t.tags or []), *(n for c in t.catalog_tags or [] for n in (c["en"], c["de"]))]


def sorted_entries(s: Session, entries: list[ListEntry], store: Store | None) -> list[dict]:
    """Group entries by aisle in the store's walking order.

    An item placed in an aisle goes there; otherwise frozen and tinned items go to those aisles, and the
    rest follows its category. Entries whose
    category no aisle has come last, grouped by category in the household's category order. Without a
    store: by category, in that order.
    Items not to be had here come at the very end (fooddex.availability): first those sold only elsewhere,
    one group per place ("Coop, Denner"), then those this branch never has, then those out of stock today.
    Each group says why in `away` (elsewhere | never_here | out_today) and where in `where`.
    """
    rules = av.all_rules(s) if store else []
    aisles = store_aisles(s, store) if store else []
    placements = store_placements(s, store) if store else {}
    by_name = {a.name.lower(): a for a in aisles}
    by_category = {c: a for a in aisles for c in a.categories}
    by_tag = tag_index(aisles)
    groups: dict[tuple[int, str], dict] = {}
    order: dict[str, int] = {k: p for k, p in s.execute(select(Category.key, Category.position))}
    away_titles = {"never_here": "Not at this branch", "out_today": "Out of stock today"}
    for e in entries:
        w = av.where(rules, av.Subject.of_entry(e)) if store else None
        why = av.verdict(w, store) if w else None
        if why == "elsewhere":
            names = av.only_names(s, w)  # type: ignore[arg-type]
            title = ", ".join(names)
            key = (10**7, title.lower())
            g = groups.setdefault(
                key,
                {"title": title, "aisle_id": None, "only_at": title, "away": why, "where": names, "entries": []},
            )
            g["entries"].append(e)
            continue
        if why:
            key = (10**7 + (1 if why == "never_here" else 2), why)
            g = groups.setdefault(
                key,
                {"title": away_titles[why], "aisle_id": None, "only_at": None, "away": why, "where": [], "entries": []},
            )
            g["entries"].append(e)
            continue
        # Frozen spinach goes to Frozen, tinned to Tins; fresh, chilled and dried follow the category.
        category = form_category(e.form, e.category) or e.category
        aisle = aisle_for(
            e.name, e.category, e.form, aisle_tags(e.type), by_name, by_category, by_tag, placements, e.type
        )
        if aisle:
            key = (aisle.position, aisle.name)
            g = groups.setdefault(
                key,
                {"title": aisle.name, "aisle_id": aisle.id, "only_at": None, "away": None, "where": [], "entries": []},
            )
        else:
            key = (10**6 + order.get(category, 10**5), category.lower())
            g = groups.setdefault(
                key,
                {"title": category, "aisle_id": None, "only_at": None, "away": None, "where": [], "entries": []},
            )
        g["entries"].append(e)
    walk = {a.id: {k: i for i, k in enumerate(a.item_order)} for a in aisles if a.item_order}
    for g in groups.values():
        if pos := walk.get(g["aisle_id"]):
            g["entries"].sort(key=lambda e: min(pos.get(k, len(pos)) for k in item_keys(e.name, e.type)))  # noqa: B023
    return [groups[k] for k in sorted(groups)]


def apply_amount(e: ListEntry, amount: float | None, unit: str | None) -> None:
    """Set how many of an entry. Without a unit it takes the one its item was last asked in (else pieces);
    with an amount, that unit is remembered on the item for next time."""
    e.amount = amount
    if amount is None:
        e.unit = unit
        return
    e.unit = unit or (e.type.unit if e.type else None) or "pcs"
    if e.type:
        e.type.unit = e.unit
