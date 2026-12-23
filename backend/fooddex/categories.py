"""Categories: the groups items sort under (Dairy, Drinks, ...), editable by the household.

Products, item types, list entries and aisles keep a category as a plain string, the category's `key`.
Every string stored there has a row here: `ensure` runs before each flush, turns a typed name ("milchprodukte")
into the key of the category with that name, and makes a new household category for a name nobody has.
Starter categories (categories.json) keep their key for good; the household renames, recolours, reorders and
hides them.

One level of sub-categories sits under them: rows with a `parent`, whose key starts with the parent's
("Sauces/Pasta sauces"), so the same name can be used under two categories. Only item types
(`subcategory`) and aisles name them; a product or entry of the item is in the category itself.
"""

import json
from pathlib import Path

from sqlalchemy import func, inspect, select
from sqlalchemy.orm import Session

from fooddex.errors import ApiError
from fooddex.models import Aisle, Category, ItemType, ListEntry, Product

OTHER = "Other"
# In a session's info while it writes a phone's change: when that was made (fooddex.sync.acting_at).
FROM_PHONE = "fooddex_sync_at"

# In the order a shop is usually walked; the household can reorder. Each holds one kind of thing, with its
# sub-categories in `subs`. Icons and colours as in packages/core.
STARTER: list[dict] = json.loads((Path(__file__).parent / "categories.json").read_text(encoding="utf-8"))

# The fields an update may change on a starter category the household has not edited.
STARTER_FIELDS = ("name_en", "name_de", "icon", "colour")


def starter_fields(item: dict) -> dict:
    # A sub-category without its own icon or colour shows its category's.
    return {
        "name_en": item.get("en", item["key"]),
        "name_de": item["de"],
        "icon": item.get("icon"),
        "colour": item.get("colour"),
    }


def sub_key(parent: str, name: str) -> str:
    return f"{parent}/{name}"[:60]


def _used(s: Session) -> set[str]:
    used = set(s.scalars(select(Product.category).distinct()))
    used |= set(s.scalars(select(ItemType.category).distinct()))
    used |= set(s.scalars(select(ListEntry.category).distinct()))
    for cats in s.scalars(select(Aisle.categories)):
        used |= set(cats or [])
    return {c for c in used if c}


def next_position(s: Session, parent: str | None = None) -> int:
    with s.no_autoflush:
        top = s.scalar(select(func.max(Category.position)).where(Category.parent.is_not_distinct_from(parent)))
    pending = [c.position or 0 for c in s.new if isinstance(c, Category) and c.parent == parent]
    return max([top if top is not None else -1, *pending]) + 1


def _starter_position(s: Session, have: dict) -> int:
    """A starter category added by an update goes just before “Other”, not after the household's own ones."""
    other = have.get(OTHER)
    if other is None:
        return next_position(s)
    at = other.position
    for c in have.values():
        if c.parent is None and c.position >= at:
            c.position += 1
    return at


def sync_categories(s: Session) -> int:
    """Add the starter categories the database lacks and a row for every name in use. Returns how many.

    Starter categories the household never edited take newer names, icons and colours from an update.
    """
    have = {c.key: c for c in s.scalars(select(Category))}
    added = 0
    for item in STARTER:
        if item["key"] not in have:
            at = _starter_position(s, have)
            have[item["key"]] = _starter(s, item["key"], item, at)
            added += 1
        else:
            _refresh(have[item["key"]], item)
        for k, child in enumerate(item["subs"]):
            key = sub_key(item["key"], child["key"])
            if key not in have:
                have[key] = _starter(s, key, child, k, parent=item["key"])
                added += 1
            else:
                _refresh(have[key], child)
    for name in sorted(_used(s) - set(have)):
        s.add(_household(s, name))
        added += 1
    s.flush()
    return added


def _starter(s: Session, key: str, item: dict, position: int, parent: str | None = None) -> Category:
    c = Category(key=key, parent=parent, starter=True, position=position, **starter_fields(item))
    s.add(c)
    return c


def _refresh(c: Category, item: dict) -> None:
    if not c.starter:  # a row made for the name before the catalog had it
        c.starter = True
        c.customised = c.name_de != c.key or c.name_en != c.key or c.icon is not None
    if not c.customised:
        for k, v in starter_fields(item).items():
            if getattr(c, k) != v:
                setattr(c, k, v)


def _household(s: Session, name: str, name_de: str | None = None, parent: str | None = None, **fields) -> Category:
    return Category(
        key=sub_key(parent, name) if parent else name,
        parent=parent,
        name_en=name,
        name_de=name_de or name,
        position=next_position(s, parent),
        **fields,
    )


def by_key(s: Session, key: str) -> Category | None:
    with s.no_autoflush:
        found = s.scalar(select(Category).where(Category.key == key))
    return found or next((c for c in s.new if isinstance(c, Category) and c.key == key), None)


def find(s: Session, name: str, exclude: int | None = None, parent: str | None = None) -> Category | None:
    """The category with this key or name, any case (also a hidden one).

    Names are looked up among the sub-categories of `parent`, or among the categories; a key finds either.
    """
    n = name.strip().lower()
    if not n:
        return None
    with s.no_autoflush:
        named = (func.lower(Category.name_en) == n) | (func.lower(Category.name_de) == n)
        stmt = select(Category).where(
            (func.lower(Category.key) == n) | (named & Category.parent.is_not_distinct_from(parent))
        )
        if exclude is not None:
            stmt = stmt.where(Category.id != exclude)
        found = s.scalars(stmt.order_by(Category.id)).first()
    if found is None:
        found = next(
            (
                c
                for c in s.new
                if isinstance(c, Category)
                and (n == c.key.lower() or (c.parent == parent and n in (c.name_en.lower(), c.name_de.lower())))
            ),
            None,
        )
    return found


def create(
    s: Session,
    name_de: str,
    name_en: str | None = None,
    uid: str | None = None,
    parent: str | None = None,
    **fields,
) -> Category:
    c = _household(s, (name_en or name_de).strip(), name_de, parent, **fields)
    if uid:
        c.uid = uid
    s.add(c)
    return c


def check_parent(s: Session, parent: str | None) -> None:
    """One level only: a sub-category's parent is a category."""
    if parent is not None and ((p := by_key(s, parent)) is None or p.parent is not None):
        raise ApiError(422, "invalid", "A sub-category needs a category to sit in")


def move(s: Session, old: str, new: str) -> None:
    """Moves everything in category `old` to `new` (a category is deleted or merged)."""
    with s.no_autoflush:
        for model in (Product, ItemType, ListEntry):
            for o in s.scalars(select(model).where(model.category == old)):  # type: ignore[attr-defined]
                o.category = new
        for a in s.scalars(select(Aisle)):
            if old in (a.categories or []):
                a.categories = list(dict.fromkeys(new if c == old else c for c in a.categories))


def remove(s: Session, c: Category, into: Category | None = None) -> None:
    """A starter category is hidden (its items stay in it); the household's own moves its items and goes."""
    if c.key == OTHER:
        raise ApiError(422, "invalid", "“Other” cannot be removed")
    if c.starter:
        c.hidden = True
        return
    if c.parent is not None:
        _drop_sub(s, c)
        return
    for child in s.scalars(select(Category).where(Category.parent == c.key)):
        _drop_sub(s, child)
    target = into if into is not None and into.id != c.id and into.parent is None else None
    move(s, c.key, target.key if target else OTHER)
    s.delete(c)


def _drop_sub(s: Session, c: Category) -> None:
    """The household's own sub-category goes; its items stay in the category."""
    with s.no_autoflush:
        for t in s.scalars(select(ItemType).where(ItemType.subcategory == c.key)):
            t.subcategory = None
        for a in s.scalars(select(Aisle)):
            if c.key in (a.categories or []):
                a.categories = [k for k in a.categories if k != c.key]
    s.delete(c)


def edit(c: Category, fields: dict) -> None:
    """Writes the sent fields; a starter category whose names, icon or colour change is marked customised."""
    if c.key == OTHER and fields.get("hidden"):
        raise ApiError(422, "invalid", "“Other” cannot be hidden")
    for k, v in fields.items():
        if v is None and k not in ("icon", "colour"):
            continue
        if k in STARTER_FIELDS and c.starter and getattr(c, k) != v:
            c.customised = True
        setattr(c, k, v)


def ensure(session: Session) -> None:
    """Before a flush: every category name written to a product, type, entry or aisle has a row."""
    touched = []
    for o in (*session.new, *session.dirty):
        if isinstance(o, Product | ItemType | ListEntry):
            attr = "category"
        elif isinstance(o, Aisle):
            attr = "categories"
        else:
            continue
        attrs = inspect(o).attrs
        changed = attrs[attr].history.has_changes()
        if isinstance(o, ItemType):
            changed = changed or attrs["subcategory"].history.has_changes()
        if o in session.new or changed:
            touched.append((o, attr))
    if not touched:
        return
    # Every key with its parent, read once: a new household writes a thousand items in one flush.
    with session.no_autoflush:
        known = {k: p for k, p in session.execute(select(Category.key, Category.parent))}
    gone = {c.key for c in session.deleted if isinstance(c, Category)}
    known = {k: p for k, p in known.items() if k not in gone}
    known |= {c.key: c.parent for c in session.new if isinstance(c, Category)}
    from_phone = session.info.get(FROM_PHONE) is not None
    for o, attr in touched:
        if from_phone:
            _retire(session, o, known)
        if attr == "category":
            o.category = _key(session, o.category, known)
            if isinstance(o, ItemType) and o.subcategory and known.get(o.subcategory) != o.category:
                o.subcategory = None  # moved to another category, or a sub-category nobody has
        else:
            keys = [_key(session, c, known, sub=True) for c in (o.categories or []) if c and c.strip()]
            if keys != list(o.categories or []):
                o.categories = list(dict.fromkeys(keys))


def _retire(s: Session, o: Product | ItemType | ListEntry | Aisle, known: dict[str, str | None]) -> None:
    """A phone that has not heard of a split still sends the old category: it must not come back."""
    from fooddex.catalog import ITEMS
    from fooddex.category_split import AISLES, successor

    if isinstance(o, Aisle):
        old = {c for c in o.categories or [] if c not in known and successor(c)}
        if old:
            o.categories = list(dict.fromkeys(n for c in o.categories for n in (AISLES[c] if c in old else [c])))
        return
    if o.category in known or (new := successor(o.category or "")) is None:
        return
    if isinstance(o, ItemType):
        new = next((i["category"] for i in ITEMS if i["key"] == o.key), new)
    elif o.type_id is not None:
        with s.no_autoflush:
            t = s.get(ItemType, o.type_id)
        new = t.category if t is not None and t.category in known else new
    o.category = new


def _key(s: Session, name: str | None, known: dict[str, str | None], sub: bool = False) -> str:
    name = (name or "").strip()[:60] or OTHER
    if name in known:
        return name if sub else known[name] or name
    if (c := find(s, name)) is not None:
        return c.key if sub or c.parent is None else c.parent
    s.add(_household(s, name))
    known[name] = None
    return name
