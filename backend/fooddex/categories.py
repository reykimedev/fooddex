"""Categories: the groups items sort under (Dairy, Drinks, ...), editable by the household.

Products, item types, list entries and aisles keep a category as a plain string, the category's `key`.
Every string stored there has a row here: `ensure` runs before each flush, turns a typed name ("milchprodukte")
into the key of the category with that name, and makes a new household category for a name nobody has.
Starter categories keep their key for good; the household renames, recolours, reorders and hides them.
"""

from sqlalchemy import func, inspect, select
from sqlalchemy.orm import Session

from fooddex.errors import ApiError
from fooddex.models import Aisle, Category, ItemType, ListEntry, Product

OTHER = "Other"

# In the order a shop is usually walked; the household can reorder. Icons and colours as in packages/core.
STARTER: list[dict] = [
    {"key": "Fruit and veg", "de": "Früchte und Gemüse", "icon": "apple", "colour": "mint"},
    {"key": "Bakery", "de": "Brot und Backwaren", "icon": "bread", "colour": "butter"},
    {"key": "Dairy", "de": "Milchprodukte", "icon": "milk", "colour": "sky"},
    {"key": "Meat and fish", "de": "Fleisch und Fisch", "icon": "meat", "colour": "rose"},
    {"key": "Frozen", "de": "Tiefkühl", "icon": "snow", "colour": "lilac"},
    {"key": "Ready meals", "de": "Fertiggerichte", "icon": "bowl", "colour": "rose"},
    {"key": "Drinks", "de": "Getränke", "icon": "bottle", "colour": "aqua"},
    {"key": "Breakfast", "de": "Frühstück", "icon": "coffee", "colour": "butter"},
    {"key": "Pasta and rice", "de": "Teigwaren und Reis", "icon": "pasta", "colour": "butter"},
    {"key": "Baking", "de": "Backen", "icon": "wheat", "colour": "butter"},
    {"key": "Spices and sauces", "de": "Gewürze und Saucen", "icon": "spice", "colour": "mint"},
    {"key": "Tins and jars", "de": "Konserven", "icon": "can", "colour": "rose"},
    {"key": "Snacks", "de": "Snacks", "icon": "crisps", "colour": "lilac"},
    {"key": "Household", "de": "Haushalt", "icon": "spray", "colour": "sky"},
    {"key": "Bathroom and pharmacy", "de": "Bad und Apotheke", "icon": "pill", "colour": "aqua"},
    {"key": "Pets and baby", "de": "Tiere und Baby", "icon": "paw", "colour": "lilac"},
    {"key": "Clothes", "de": "Kleidung", "icon": "shirt", "colour": "rose"},
    {"key": "Sport", "de": "Sport", "icon": "ball", "colour": "aqua"},
    {"key": "Tech", "de": "Technik", "icon": "plug", "colour": "sky"},
    {"key": "Furniture", "de": "Möbel", "icon": "chair", "colour": "butter"},
    {"key": "Hobby", "de": "Hobby", "icon": "palette", "colour": "lilac"},
    {"key": "Free time", "de": "Freizeit", "icon": "puzzle", "colour": "mint"},
    {"key": OTHER, "de": "Sonstiges", "icon": "basket", "colour": "grey"},
]

# The fields an update may change on a starter category the household has not edited.
STARTER_FIELDS = ("name_en", "name_de", "icon", "colour")


def starter_fields(item: dict) -> dict:
    return {"name_en": item["key"], "name_de": item["de"], "icon": item["icon"], "colour": item["colour"]}


def _used(s: Session) -> set[str]:
    used = set(s.scalars(select(Product.category).distinct()))
    used |= set(s.scalars(select(ItemType.category).distinct()))
    used |= set(s.scalars(select(ListEntry.category).distinct()))
    for cats in s.scalars(select(Aisle.categories)):
        used |= set(cats or [])
    return {c for c in used if c}


def next_position(s: Session) -> int:
    with s.no_autoflush:
        top = s.scalar(select(func.max(Category.position)))
    pending = [c.position or 0 for c in s.new if isinstance(c, Category)]
    return max([top if top is not None else -1, *pending]) + 1


def _starter_position(s: Session, have: dict) -> int:
    """A starter category added by an update goes just before “Other”, not after the household's own ones."""
    other = have.get(OTHER)
    if other is None:
        return next_position(s)
    at = other.position
    for c in have.values():
        if c is not None and c.position >= at:
            c.position += 1
    return at


def sync_categories(s: Session) -> int:
    """Add the starter categories the database lacks and a row for every name in use. Returns how many.

    Starter categories the household never edited take newer names, icons and colours from an update.
    """
    have = {c.key: c for c in s.scalars(select(Category))}
    added = 0
    for item in STARTER:
        if (c := have.get(item["key"])) is not None:
            if not c.starter:  # a row made for the name before the catalog had it
                c.starter = True
                c.customised = c.name_de != c.key or c.name_en != c.key or c.icon is not None
            if not c.customised:
                for k, v in starter_fields(item).items():
                    if getattr(c, k) != v:
                        setattr(c, k, v)
            continue
        s.add(Category(key=item["key"], starter=True, position=_starter_position(s, have), **starter_fields(item)))
        have[item["key"]] = None  # type: ignore[assignment]
        added += 1
    for name in sorted(_used(s) - set(have)):
        s.add(_household(s, name))
        added += 1
    s.flush()
    return added


def _household(s: Session, name: str, name_de: str | None = None, **fields) -> Category:
    return Category(key=name, name_en=name, name_de=name_de or name, position=next_position(s), **fields)


def find(s: Session, name: str, exclude: int | None = None) -> Category | None:
    """The category with this key or name, any case (also a hidden one)."""
    n = name.strip().lower()
    if not n:
        return None
    with s.no_autoflush:
        stmt = select(Category).where(
            (func.lower(Category.key) == n) | (func.lower(Category.name_en) == n) | (func.lower(Category.name_de) == n)
        )
        if exclude is not None:
            stmt = stmt.where(Category.id != exclude)
        found = s.scalars(stmt.order_by(Category.id)).first()
    if found is None:
        found = next(
            (
                c
                for c in s.new
                if isinstance(c, Category) and n in (c.key.lower(), c.name_en.lower(), c.name_de.lower())
            ),
            None,
        )
    return found


def create(s: Session, name_de: str, name_en: str | None = None, uid: str | None = None, **fields) -> Category:
    c = _household(s, (name_en or name_de).strip(), name_de, **fields)
    if uid:
        c.uid = uid
    s.add(c)
    return c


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
    move(s, c.key, into.key if into is not None and into.id != c.id else OTHER)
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
        if o in session.new or inspect(o).attrs[attr].history.has_changes():
            touched.append((o, attr))
    if not touched:
        return
    for o, attr in touched:
        if attr == "category":
            o.category = _key(session, o.category)
        else:
            keys = [_key(session, c) for c in (o.categories or []) if c and c.strip()]
            if keys != list(o.categories or []):
                o.categories = list(dict.fromkeys(keys))


def _key(s: Session, name: str | None) -> str:
    name = (name or "").strip()[:60] or OTHER
    if (c := find(s, name)) is not None:
        return c.key
    s.add(_household(s, name))
    return name
