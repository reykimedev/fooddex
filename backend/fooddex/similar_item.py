"""The item a new own item is most like, so it starts in that one's category instead of in Other.

"Erdbeerjoghurt" is like Joghurt, "Rivella blau" like the household's own "Rivella rot". The phone does the
same (packages/core/src/similarItem.ts); both run the cases in similarItem.cases.json.
"""

import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from fooddex.categories import OTHER
from fooddex.models import BuiltinChainSeen, ItemType

SEEN = "items:similar_category"  # in builtin_chains_seen, next to the other parts done once

# What something is made of: "Chips Paprika" are chips and "Apple juice" is a drink, in any word order.
_INGREDIENTS = {
    "Fruit",
    "Vegetables",
    "Dried fruit",
    "Spices",
    "Nuts",
    "Seeds",
    "Honey",
    "Eggs",
    "Meat",
    "Fish",
    "Cheese",
}
# After these comes what is in it or what it is for: "Nudeln mit Tomatensauce" are noodles.
_JOINERS = {
    "mit",
    "ohne",
    "für",
    "in",
    "im",
    "an",
    "aus",
    "zum",
    "zur",
    "with",
    "without",
    "for",
    "from",
    "of",
    "au",
    "aux",
    "à",
    "al",
    "alla",
}
# Words two unlike things can start with.
_PLAIN = {
    "bio",
    "organic",
    "vegan",
    "vegane",
    "veganer",
    "veganes",
    "classic",
    "original",
    "light",
    "mini",
    "maxi",
    "swiss",
    "schweizer",
    "the",
    "der",
    "die",
    "das",
    "neue",
    "neuer",
    "neues",
    "new",
    "alte",
    "alter",
    "altes",
    "old",
    "my",
    "mein",
    "meine",
    "frisch",
    "frische",
    "frischer",
    "frisches",
    "fresh",
    "frozen",
    "gross",
    "grosse",
    "grosser",
    "grosses",
    "big",
    "large",
    "klein",
    "kleine",
    "kleiner",
    "kleines",
    "small",
    "little",
    "süss",
    "süsse",
    "süsser",
    "süsses",
    "sweet",
    "hot",
    "heiss",
    "heisse",
    "cold",
    "kalt",
    "kalte",
    "dry",
    "getrocknete",
    "dried",
    "rot",
    "rote",
    "roter",
    "rotes",
    "red",
    "blau",
    "blaue",
    "blauer",
    "blaues",
    "blue",
    "grün",
    "grüne",
    "grüner",
    "grünes",
    "green",
    "gelb",
    "gelbe",
    "gelber",
    "gelbes",
    "yellow",
    "weiss",
    "weisse",
    "weisser",
    "weisses",
    "white",
    "schwarz",
    "schwarze",
    "schwarzer",
    "schwarzes",
    "black",
    "braun",
    "braune",
    "brauner",
    "braunes",
    "brown",
    "rosa",
    "pink",
    "orange",
}
# Short words that end many compounds ("Früchtetee"); others would turn up by chance ("Aubergine", Gin).
_SHORT_ENDS = {"tee", "öl", "eis"}
_PLURALS = {"", "e", "n", "s", "en", "es", "er"}


def _words(name: str) -> list[str]:
    return [w for w in re.split(r"[\W_]+", name.lower()) if w]


def _same_word(a: str, b: str) -> bool:
    """Also when one is the plural of the other ("Tomate", "Tomaten")."""
    short, long = sorted((a, b), key=len)
    return a == b or (len(short) >= 4 and long.startswith(short) and long[len(short) :] in _PLURALS)


def _ends_word(w: str, known: str) -> bool:
    """The known word ends the word as a compound: "Erdbeerjoghurt" is a Joghurt."""
    if w in _PLAIN or (len(known) < 4 and known not in _SHORT_ENDS):
        return False
    if len(w) >= len(known) + 3 and w.endswith(known):
        return True
    # The ends may differ in number ("Rispentomate", "Tomaten"); not for short names ("Hagebuttentee", Ente).
    for at in range(3, len(w) - 4):
        short, long = sorted((w[at:], known), key=len)
        if len(short) >= 5 and long.startswith(short) and long[len(short) :] in {"n", "s", "en", "es"}:
            return True
    return False


def _fits(own: list[str], theirs: list[str]) -> bool:
    # Only the first word of the known name can be the end of a compound.
    return all(
        _same_word(w, k) or (j == 0 and _ends_word(w, k)) for j, (w, k) in enumerate(zip(own, theirs, strict=True))
    )


def similar_item(items: list[ItemType], name: str) -> ItemType | None:
    words = _words(name)
    if not words:
        return None
    cut = next((i for i, w in enumerate(words) if i > 0 and w in _JOINERS), len(words))
    own = words[:cut]
    known = [t for t in items if not t.hidden and t.category != OTHER]
    names = [(t, i, _words(n)) for t in known for i, n in enumerate([t.name_de, t.name_en, *(t.aliases or [])])]
    best: tuple[tuple, ItemType] | None = None
    for end in range(1, len(own) + 1):
        # The best item named by the words up to here: the longest name, then a real one before an other name,
        # then the same form, then the household's own.
        here: tuple[tuple, ItemType] | None = None
        for t, i, theirs in names:
            at = end - len(theirs)
            if not theirs or at < 0 or not _fits(own[at:end], theirs):
                continue
            rank = (len(" ".join(theirs)), i < 2, own[end - 1].endswith(theirs[-1]), t.key is None)
            if here is None or rank > here[0]:
                here = (rank, t)
        if here is None:
            continue
        # What it is comes before what is in it, then the later word ("Apple juice", "Chips Paprika").
        rank = (here[1].category not in _INGREDIENTS, end)
        if best is None or rank > best[0]:
            best = (rank, here[1])
    if best:
        return best[1]
    # The household's own items that start the same ("Rivella blau", "Rivella rot"), when they agree.
    first = words[0]
    if len(first) < 4 or first in _PLAIN:
        return None
    alike = [t for t in known if t.key is None and any(_words(n)[:1] == [first] for n in (t.name_de, t.name_en))]
    return alike[0] if len({t.category for t in alike}) == 1 else None


def place(s: Session, t: ItemType) -> bool:
    """Gives an own item nobody chose a category for the one of the item it is most like."""
    from fooddex.services import edit_type

    items = [x for x in s.scalars(select(ItemType).order_by(ItemType.id)) if x is not t]
    like = similar_item(items, t.name_de) or similar_item(items, t.name_en)
    if like is None:
        return False
    # Its icon too when it has none: "Erdbeerjoghurt" is no beer.
    edit_type(t, {"category": like.category, "subcategory": like.subcategory, "icon": t.icon or like.icon})
    return True


def place_all(s: Session) -> None:
    """Once per household: its own items that landed in Other before new ones were placed by themselves."""
    if s.scalar(select(BuiltinChainSeen).where(BuiltinChainSeen.key == SEEN)) is not None:
        return
    s.add(BuiltinChainSeen(key=SEEN))
    own = select(ItemType).where(ItemType.key.is_(None), ItemType.category == OTHER, ItemType.hidden.is_(False))
    for t in s.scalars(own.order_by(ItemType.id)).all():
        place(s, t)
    s.flush()
