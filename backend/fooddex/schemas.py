"""Request bodies, checked with Pydantic. Responses are built in fooddex.serialize."""

from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator

Colour = Literal[
    "mint",
    "lilac",
    "butter",
    "sky",
    "rose",
    "aqua",
    "red",
    "pink",
    "lime",
    "brown",
    "blue",
    "violet",
    "olive",
    "green",
    "grey",
]
Form = Literal["fresh", "chilled", "frozen", "tinned", "dried"]
# Units on the shopping list (stock uses the same names).
Unit = Literal["pcs", "pack", "g", "kg", "ml", "l"]
# How often an item comes back on the list (#51).
RepeatUnit = Literal["day", "week", "month"]


class In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class PlaceIn(In):
    name: str = Field(min_length=1, max_length=80)
    kind: Literal["place", "box"] = "place"
    parent_id: int | None = None
    icon: str = Field(default="jar", max_length=40)
    colour: Colour = "mint"
    label_code: str | None = Field(default=None, max_length=64)
    check_every_days: int | None = Field(default=None, ge=1, le=365)


class PlacePatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    label_code: str | None = Field(default=None, max_length=64)
    check_every_days: int | None = Field(default=None, ge=1, le=365)
    position: int | None = None


Tag = Annotated[str, Field(min_length=1, max_length=80)]


def tidy_tags(tags: list[str]) -> list[str]:
    """Trims each tag and drops doubles ("bbq" after "BBQ"), keeping the first spelling."""
    out: list[str] = []
    for t in (" ".join(x.split()) for x in tags):
        if t.casefold() not in {o.casefold() for o in out}:
            out.append(t)
    return out


# The household's own tags on an item ("Raclette", "BBQ", "Cleaning").
HouseTags = Annotated[
    list[Annotated[str, Field(min_length=1, max_length=30)]], Field(max_length=20), AfterValidator(tidy_tags)
]
# Other names the household finds an item by ("Anke" for butter).
OwnAliases = Annotated[
    list[Annotated[str, Field(min_length=1, max_length=80)]], Field(max_length=50), AfterValidator(tidy_tags)
]
NutritionKey = Literal["energy_kcal", "fat", "saturated_fat", "carbohydrates", "sugars", "fiber", "proteins", "salt"]
Nutrition = dict[NutritionKey, Annotated[float, Field(ge=0, le=10000)]]


class ProductDetails(In):
    """What Open Food Facts fills in on a scan; all of it can be corrected by hand."""

    package_amount: float | None = Field(default=None, gt=0, le=100000)
    package_unit: str | None = Field(default=None, max_length=16)
    pack_count: int | None = Field(default=None, ge=1, le=1000)
    labels: list[Tag] | None = Field(default=None, max_length=100)
    allergens: list[Tag] | None = Field(default=None, max_length=100)
    traces: list[Tag] | None = Field(default=None, max_length=100)
    nutrition: Nutrition | None = None
    nutriscore: Literal["a", "b", "c", "d", "e"] | None = None
    nova: int | None = Field(default=None, ge=1, le=4)
    storage: str | None = Field(default=None, max_length=1000)
    form: Form | None = None


# Columns that hold a list or a dict: left out (not None) when not sent.
NOT_NULL_DETAILS = ("labels", "allergens", "traces", "nutrition")


def without_unset_details(fields: dict) -> dict:
    return {k: v for k, v in fields.items() if not (k in NOT_NULL_DETAILS and v is None)}


class ProductIn(ProductDetails):
    name: str = Field(min_length=1, max_length=160)
    barcode: str | None = Field(default=None, pattern=r"^\d{8,14}$")
    brand: str | None = Field(default=None, max_length=120)
    category: str = Field(default="Other", max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    min_stock: float = Field(default=0, ge=0)
    min_fill: int = Field(default=0, ge=0, le=90)
    list_id: int | None = None
    type_id: int | None = None


class ProductPatch(ProductDetails):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    category: str | None = Field(default=None, max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    min_stock: float | None = Field(default=None, ge=0)
    min_fill: int | None = Field(default=None, ge=0, le=90)
    list_id: int | None = None
    auto_list: bool | None = None
    # Days an opened package keeps; null: the item's rule or the storage text.
    opened_days: int | None = Field(default=None, ge=1, le=3650)
    type_id: int | None = None
    brand: str | None = Field(default=None, max_length=120)
    # True: sold anywhere, whatever its brand's or type's store rules say.
    sold_anywhere: bool | None = None
    favourite: bool | None = None


class TypeIn(In):
    name_de: str = Field(min_length=1, max_length=80)
    name_en: str | None = Field(default=None, min_length=1, max_length=80)
    category: str = Field(default="Other", max_length=60)
    subcategory: str | None = Field(default=None, max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    form: Form | None = None
    off_tags: list[Tag] = Field(default_factory=list, max_length=50)
    tags: HouseTags = Field(default_factory=list)
    own_aliases: OwnAliases = Field(default_factory=list)
    min_stock: float = Field(default=0, ge=0)
    min_fill: int = Field(default=0, ge=0, le=90)
    repeat_every: int = Field(default=0, ge=0, le=12)
    repeat_unit: RepeatUnit = "week"
    repeat_next: date | None = None
    auto_list: bool = True
    list_id: int | None = None


class TypePatch(In):
    name_de: str | None = Field(default=None, min_length=1, max_length=80)
    name_en: str | None = Field(default=None, min_length=1, max_length=80)
    category: str | None = Field(default=None, max_length=60)
    subcategory: str | None = Field(default=None, max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    form: Form | None = None
    off_tags: list[Tag] | None = Field(default=None, max_length=50)
    tags: HouseTags | None = None
    own_aliases: OwnAliases | None = None
    min_stock: float | None = Field(default=None, ge=0)
    min_fill: int | None = Field(default=None, ge=0, le=90)
    repeat_every: int | None = Field(default=None, ge=0, le=12)
    repeat_unit: RepeatUnit | None = None
    repeat_next: date | None = None
    auto_list: bool | None = None
    # Days an opened package keeps; null: no rule.
    opened_days: int | None = Field(default=None, ge=1, le=3650)
    list_id: int | None = None
    preferred_product_id: int | None = None
    hidden: bool | None = None
    favourite: bool | None = None


class TypeAssignment(In):
    product_id: int
    type_id: int | None


class TypeAssign(In):
    """Group products under a type in one go (catalog: "group untyped products")."""

    assignments: list[TypeAssignment] = Field(max_length=500)


class StockIn(In):
    product_id: int
    place_id: int
    quantity: float = Field(default=1, gt=0, le=10000)
    unit: str = Field(default="pcs", max_length=16)
    expires_on: date | None = None
    # Empty takes the product's package size.
    package_amount: float | None = Field(default=None, gt=0, le=100000)
    package_unit: str | None = Field(default=None, max_length=16)
    fill_percent: int | None = Field(default=None, ge=0, le=100)


class StockPatch(In):
    """Package size and how full the open one is. Amounts change only through add and use."""

    package_amount: float | None = Field(default=None, gt=0, le=100000)
    package_unit: str | None = Field(default=None, max_length=16)
    fill_percent: int | None = Field(default=None, ge=0, le=100)
    # Opened on this day: the opened countdown starts (fooddex.opened). Null: not opened.
    opened_on: date | None = None


class StockUse(In):
    amount: float = Field(default=1, gt=0, le=10000)


class StockMove(In):
    place_id: int


class StockMerge(In):
    """Pour the open package of another batch of the same thing into this one."""

    from_id: int


class ListIn(In):
    name: str = Field(min_length=1, max_length=60)


class ListPatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    auto_store: bool | None = None


ChainKind = Literal["supermarket", "discounter", "convenience", "department", "drugstore", "diy", "online", "specialty"]


class ChainIn(In):
    name: str = Field(min_length=1, max_length=80)
    colour: Colour = "mint"


class ChainPatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    colour: Colour | None = None
    kind: ChainKind | None = None
    website: str | None = Field(default=None, max_length=200, pattern=r"^https://")


class ChainLayoutIn(In):
    """Take the newer aisles Fooddex ships for this chain, or keep the household's own."""

    use: bool


class StoreIn(In):
    name: str = Field(min_length=1, max_length=80)
    chain_id: int | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class StorePatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    address: str | None = Field(default=None, max_length=200)


ItemName = Annotated[str, Field(min_length=1, max_length=160)]


class AisleIn(In):
    """Exactly one owner: a chain, or a branch with its own aisles."""

    chain_id: int | None = None
    store_id: int | None = None
    name: str = Field(min_length=1, max_length=60)
    categories: list[str] = Field(default_factory=list, max_length=300)
    tags: list[str] = Field(default_factory=list, max_length=50)


class AislePatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    categories: list[str] | None = Field(default=None, max_length=300)
    tags: list[str] | None = Field(default=None, max_length=50)
    # The items in walking order, by name; the ones not named come after them.
    item_order: list[ItemName] | None = Field(default=None, max_length=2000)


class AisleOrder(In):
    aisle_ids: list[int] = Field(min_length=1, max_length=100)


class PlacementIn(In):
    chain_id: int | None = None
    store_id: int | None = None
    item: str = Field(min_length=1, max_length=160)
    aisle_name: str = Field(min_length=1, max_length=60)


class ListStoresIn(In):
    store_ids: list[int] = Field(max_length=50)


class EntryIn(In):
    name: str = Field(min_length=1, max_length=160)
    note: str = Field(default="", max_length=500)
    category: str = Field(default="Other", max_length=60)
    form: Form | None = None
    labels: list[Tag] = Field(default_factory=list, max_length=20)
    product_id: int | None = None
    type_id: int | None = None
    chain_id: int | None = None
    amount: float | None = Field(default=None, gt=0, le=100000)
    unit: Unit | None = None


class EntryPatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    note: str | None = Field(default=None, max_length=500)
    category: str | None = Field(default=None, max_length=60)
    form: Form | None = None
    labels: list[Tag] | None = Field(default=None, max_length=20)
    done: bool | None = None
    chain_id: int | None = None
    # Pick another product of the type, or None for "any".
    product_id: int | None = None
    # None clears the amount ("some").
    amount: float | None = Field(default=None, gt=0, le=100000)
    unit: Unit | None = None
    # Ticked off in this branch: remembered for "where to get it".
    store_id: int | None = None


# Sync: actions a phone queued while offline. References use uids, so rows made offline can be named.

Uid = Annotated[str, Field(pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")]

ACTION_TYPES = (
    "list.create",
    "list.update",
    "list.delete",
    "list.clear_done",
    "entry.create",
    "entry.update",
    "entry.delete",
    "product.create",
    "product.update",
    "history.add",
    "history.rate",
    "history.never_buy",
    "type.create",
    "type.update",
    "type.delete",
    "place.create",
    "place.update",
    "place.checked",
    "place.delete",
    "stock.add",
    "stock.use",
    "stock.move",
    "category.create",
    "category.update",
    "category.delete",
    "chain.create",
    "chain.update",
    "chain.delete",
    "store.create",
    "store.update",
    "store.delete",
    "store.customise",
    "store.inherit",
    "aisle.create",
    "aisle.update",
    "aisle.delete",
    "aisle.order",
    "placement.set",
    "placement.delete",
    "brand.create",
    "brand.update",
    "brand.delete",
    "list.stores",
    "price.add",
    "price.delete",
    "reminder.dismiss",
    "reminder.settings",
    "card.create",
    "card.update",
    "card.delete",
    "rule.create",
    "rule.delete",
    "stock.update",
    "stock.merge",
    "stock.delete",
)


class SyncActionIn(In):
    id: Uid
    type: Literal[ACTION_TYPES]  # type: ignore[valid-type]
    uid: Uid
    data: dict = Field(default_factory=dict)
    # When the change was made, on the phone's hybrid clock; the newest change to a field wins (fooddex.sync).
    at: datetime | None = None


class SyncPush(In):
    actions: list[SyncActionIn] = Field(max_length=200)


class SyncListCreate(ListIn):
    pass


class SyncClearDone(In):
    entry_uids: list[Uid] = Field(max_length=500)


class SyncEntryCreate(In):
    list_uid: Uid
    name: str = Field(min_length=1, max_length=160)
    note: str = Field(default="", max_length=500)
    category: str = Field(default="Other", max_length=60)
    form: Form | None = None
    labels: list[Tag] = Field(default_factory=list, max_length=20)
    product_uid: Uid | None = None
    type_uid: Uid | None = None
    chain_uid: Uid | None = None
    amount: float | None = Field(default=None, gt=0, le=100000)
    unit: Unit | None = None


class SyncEntryUpdate(In):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    note: str | None = Field(default=None, max_length=500)
    category: str | None = Field(default=None, max_length=60)
    form: Form | None = None
    labels: list[Tag] | None = Field(default=None, max_length=20)
    done: bool | None = None
    chain_uid: Uid | None = None
    product_uid: Uid | None = None
    amount: float | None = Field(default=None, gt=0, le=100000)
    unit: Unit | None = None
    # Ticked off in this branch: remembered for "where to get it".
    store_uid: Uid | None = None


class SyncProductCreate(ProductDetails):
    name: str = Field(min_length=1, max_length=160)
    barcode: str | None = Field(default=None, pattern=r"^\d{8,14}$")
    brand: str | None = Field(default=None, max_length=120)
    category: str = Field(default="Other", max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    min_stock: float = Field(default=0, ge=0)
    min_fill: int = Field(default=0, ge=0, le=90)
    auto_list: bool = True
    list_uid: Uid | None = None
    type_uid: Uid | None = None


class SyncProductUpdate(ProductDetails):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    category: str | None = Field(default=None, max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    min_stock: float | None = Field(default=None, ge=0)
    min_fill: int | None = Field(default=None, ge=0, le=90)
    auto_list: bool | None = None
    favourite: bool | None = None
    list_uid: Uid | None = None
    type_uid: Uid | None = None


class SyncTypeCreate(In):
    name_de: str = Field(min_length=1, max_length=80)
    name_en: str | None = Field(default=None, min_length=1, max_length=80)
    category: str = Field(default="Other", max_length=60)
    subcategory: str | None = Field(default=None, max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    form: Form | None = None
    off_tags: list[Tag] = Field(default_factory=list, max_length=50)
    tags: HouseTags = Field(default_factory=list)
    own_aliases: OwnAliases = Field(default_factory=list)
    min_stock: float = Field(default=0, ge=0)
    min_fill: int = Field(default=0, ge=0, le=90)
    repeat_every: int = Field(default=0, ge=0, le=12)
    repeat_unit: RepeatUnit = "week"
    repeat_next: date | None = None
    auto_list: bool = True
    list_uid: Uid | None = None


class SyncTypeUpdate(In):
    name_de: str | None = Field(default=None, min_length=1, max_length=80)
    name_en: str | None = Field(default=None, min_length=1, max_length=80)
    category: str | None = Field(default=None, max_length=60)
    subcategory: str | None = Field(default=None, max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    form: Form | None = None
    off_tags: list[Tag] | None = Field(default=None, max_length=50)
    tags: HouseTags | None = None
    own_aliases: OwnAliases | None = None
    min_stock: float | None = Field(default=None, ge=0)
    min_fill: int | None = Field(default=None, ge=0, le=90)
    repeat_every: int | None = Field(default=None, ge=0, le=12)
    repeat_unit: RepeatUnit | None = None
    repeat_next: date | None = None
    auto_list: bool | None = None
    hidden: bool | None = None
    favourite: bool | None = None
    list_uid: Uid | None = None
    preferred_product_uid: Uid | None = None


class SyncPlaceCreate(In):
    name: str = Field(min_length=1, max_length=80)
    kind: Literal["place", "box"] = "place"
    parent_uid: Uid | None = None
    icon: str = Field(default="jar", max_length=40)
    colour: Colour = "mint"
    label_code: str | None = Field(default=None, max_length=64)
    check_every_days: int | None = Field(default=None, ge=1, le=365)


class SyncStockAdd(In):
    product_uid: Uid
    place_uid: Uid
    quantity: float = Field(default=1, gt=0, le=10000)
    unit: str = Field(default="pcs", max_length=16)
    expires_on: date | None = None
    package_amount: float | None = Field(default=None, gt=0, le=100000)
    package_unit: str | None = Field(default=None, max_length=16)
    fill_percent: int | None = Field(default=None, ge=0, le=100)


class SyncStockUse(StockUse):
    # The list entry the phone already showed for "last one used", so it keeps its uid.
    entry_uid: Uid | None = None


class SyncStockMove(In):
    place_uid: Uid


class SyncStockMerge(In):
    from_uid: Uid
    entry_uid: Uid | None = None


class PriceIn(In):
    amount_cents: int = Field(gt=0, le=10_000_000)
    store_id: int | None = None
    chain_id: int | None = None
    seen_on: date | None = None
    discounted: bool = False
    source: Literal["manual", "receipt"] = "manual"


class CategoryIn(In):
    name_de: str = Field(min_length=1, max_length=60)
    # The key of the category it is a sub-category of.
    parent: str | None = Field(default=None, max_length=60)
    name_en: str | None = Field(default=None, min_length=1, max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None


class CategoryPatch(In):
    name_de: str | None = Field(default=None, min_length=1, max_length=60)
    name_en: str | None = Field(default=None, min_length=1, max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    position: int | None = Field(default=None, ge=0, le=10000)
    hidden: bool | None = None


class CategoryOrder(In):
    """Category ids in the new order; categories left out keep their order after them."""

    ids: list[int] = Field(max_length=500)


class SyncCategoryCreate(CategoryIn):
    pass


class SyncCategoryUpdate(CategoryPatch):
    pass


class SyncCategoryDelete(In):
    # Where the household's own category's items go; "Other" when left out.
    into_uid: Uid | None = None


# Where items are sold (fooddex.availability)

RuleKind = Literal["only", "never", "out_today"]


class BrandIn(In):
    name: str = Field(min_length=1, max_length=120)
    off_tag: str | None = Field(default=None, max_length=120)


class BrandPatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    # The chains its products are sold at; [] means anywhere.
    chain_ids: list[int] | None = Field(default=None, max_length=50)


class RuleIn(In):
    """One place (chain or branch), one kind, one subject."""

    chain_id: int | None = None
    store_id: int | None = None
    kind: RuleKind
    brand_id: int | None = None
    product_id: int | None = None
    type_id: int | None = None
    item: str | None = Field(default=None, min_length=1, max_length=160)
    off_tag: str | None = Field(default=None, max_length=120)


# Stores edited offline (#258). Rows are named by uid; the action's uid is the row it is about.


class SyncChainCreate(ChainIn):
    pass


class SyncStoreCreate(In):
    name: str = Field(min_length=1, max_length=80)
    chain_uid: Uid | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class SyncStoreCustomise(In):
    """The uids the phone gave the copies of the chain's aisles, in walking order."""

    aisle_uids: list[Uid] = Field(default_factory=list, max_length=100)


class SyncAisleCreate(In):
    chain_uid: Uid | None = None
    store_uid: Uid | None = None
    name: str = Field(min_length=1, max_length=60)
    categories: list[str] = Field(default_factory=list, max_length=300)
    tags: list[str] = Field(default_factory=list, max_length=50)


class SyncAisleOrder(In):
    aisle_uids: list[Uid] = Field(min_length=1, max_length=100)


class SyncPlacementSet(In):
    chain_uid: Uid | None = None
    store_uid: Uid | None = None
    item: str = Field(min_length=1, max_length=160)
    aisle_name: str = Field(min_length=1, max_length=60)


class SyncBrandUpdate(In):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    # The chains its products are sold at; [] means anywhere.
    chain_uids: list[Uid] | None = Field(default=None, max_length=50)


class SyncListStores(In):
    store_uids: list[Uid] = Field(max_length=50)


class SyncPriceAdd(In):
    """A price seen in a store, added offline (#259). The action's uid is the new price's."""

    product_uid: Uid
    store_uid: Uid | None = None
    chain_uid: Uid | None = None
    amount_cents: int = Field(gt=0, le=10_000_000)
    seen_on: date | None = None
    discounted: bool = False
    source: Literal["manual", "receipt"] = "manual"


_HM = r"^([01]\d|2[0-3]):[0-5]\d$"
ReminderKind = Literal["out", "low", "expiring", "expired", "check"]


class SyncReminderDismiss(In):
    """Put a reminder away (#260). The phone works reminders out itself, so it names one by its key."""

    key: str = Field(min_length=1, max_length=120)
    kind: ReminderKind
    title: str = Field(max_length=200)
    detail: dict = Field(default_factory=dict)
    # Who the phone is signed in as, for its own copy. The server goes by the session, never by this.
    user_id: int | None = None


class SyncReminderSettings(In):
    """The member's own reminder switches (#260); fields left out stay, the times take null to turn off."""

    kinds: list[ReminderKind] | None = None
    expiring_days: int | None = Field(default=None, ge=0, le=30)
    quiet_from: Annotated[str, Field(pattern=_HM)] | None = None
    quiet_until: Annotated[str, Field(pattern=_HM)] | None = None
    digest_at: Annotated[str, Field(pattern=_HM)] | None = None
    user_id: int | None = None


_CARD_NUMBER = r"^[\x20-\x7e]+$"  # what a till scanner reads back: printable ASCII
CardFormat = Literal["ean13", "code128", "qr"]


class SyncCardCreate(In):
    """A store card added offline (#261). The action's uid is the card's; who adds it owns it."""

    name: str = Field(min_length=1, max_length=80)
    number: Annotated[str, AfterValidator(str.strip), Field(min_length=1, max_length=80, pattern=_CARD_NUMBER)]
    format: CardFormat = "code128"
    chain_uid: Uid | None = None
    shared: bool = False


class SyncCardUpdate(In):
    """Only who added a card changes it; fields left out stay, chain_uid takes null."""

    name: str | None = Field(default=None, min_length=1, max_length=80)
    number: (
        Annotated[str, AfterValidator(str.strip), Field(min_length=1, max_length=80, pattern=_CARD_NUMBER)] | None
    ) = None
    format: CardFormat | None = None
    chain_uid: Uid | None = None
    shared: bool | None = None


class SyncHistoryRate(In):
    """The member's own rating and taste note (the action's uid is the product's); both empty removes it."""

    stars: int | None = Field(default=None, ge=1, le=5)
    note: str | None = Field(default=None, max_length=200)
    # Who the phone is signed in as, for its own copy. The server goes by the session, never by this.
    user_id: int | None = None

    @field_validator("note")
    @classmethod
    def _strip(cls, v: str | None) -> str | None:
        return (v or "").strip() or None


class SyncNeverBuy(In):
    never_buy: bool
    # For the phone's own copy only, as in SyncHistoryRate.
    user_id: int | None = None
    user_name: str | None = Field(default=None, max_length=80)


class SyncRuleCreate(In):
    chain_uid: Uid | None = None
    store_uid: Uid | None = None
    kind: RuleKind
    brand_uid: Uid | None = None
    product_uid: Uid | None = None
    type_uid: Uid | None = None
    item: str | None = Field(default=None, min_length=1, max_length=160)
    off_tag: str | None = Field(default=None, max_length=120)
