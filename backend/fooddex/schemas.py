"""Request bodies, checked with Pydantic. Responses are built in fooddex.serialize."""

from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Colour = Literal["mint", "lilac", "butter", "sky", "rose", "aqua", "green", "grey"]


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


class ProductIn(In):
    name: str = Field(min_length=1, max_length=160)
    barcode: str | None = Field(default=None, pattern=r"^\d{8,14}$")
    brand: str | None = Field(default=None, max_length=120)
    category: str = Field(default="Other", max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    min_stock: float = Field(default=0, ge=0)
    list_id: int | None = None


class ProductPatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    category: str | None = Field(default=None, max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    min_stock: float | None = Field(default=None, ge=0)
    list_id: int | None = None
    auto_list: bool | None = None


class StockIn(In):
    product_id: int
    place_id: int
    quantity: float = Field(default=1, gt=0, le=10000)
    unit: str = Field(default="pcs", max_length=16)
    expires_on: date | None = None


class StockUse(In):
    amount: float = Field(default=1, gt=0, le=10000)


class StockMove(In):
    place_id: int


class ListIn(In):
    name: str = Field(min_length=1, max_length=60)


class ListPatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    auto_store: bool | None = None


class ChainIn(In):
    name: str = Field(min_length=1, max_length=80)
    colour: Colour = "mint"


class ChainPatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    colour: Colour | None = None


class StoreIn(In):
    name: str = Field(min_length=1, max_length=80)
    chain_id: int | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class StorePatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class AisleIn(In):
    """Exactly one owner: a chain, or a branch with its own aisles."""

    chain_id: int | None = None
    store_id: int | None = None
    name: str = Field(min_length=1, max_length=60)
    categories: list[str] = Field(default_factory=list, max_length=50)


class AislePatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    categories: list[str] | None = Field(default=None, max_length=50)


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
    product_id: int | None = None
    chain_id: int | None = None


class EntryPatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    note: str | None = Field(default=None, max_length=500)
    category: str | None = Field(default=None, max_length=60)
    done: bool | None = None
    chain_id: int | None = None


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
    "place.create",
    "place.update",
    "place.checked",
    "place.delete",
    "stock.add",
    "stock.use",
    "stock.move",
)


class SyncActionIn(In):
    id: Uid
    type: Literal[ACTION_TYPES]  # type: ignore[valid-type]
    uid: Uid
    data: dict = Field(default_factory=dict)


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
    product_uid: Uid | None = None
    chain_uid: Uid | None = None


class SyncEntryUpdate(In):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    note: str | None = Field(default=None, max_length=500)
    category: str | None = Field(default=None, max_length=60)
    done: bool | None = None
    chain_uid: Uid | None = None


class SyncProductCreate(In):
    name: str = Field(min_length=1, max_length=160)
    barcode: str | None = Field(default=None, pattern=r"^\d{8,14}$")
    brand: str | None = Field(default=None, max_length=120)
    category: str = Field(default="Other", max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    min_stock: float = Field(default=0, ge=0)
    auto_list: bool = True
    list_uid: Uid | None = None


class SyncProductUpdate(In):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    category: str | None = Field(default=None, max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    colour: Colour | None = None
    min_stock: float | None = Field(default=None, ge=0)
    auto_list: bool | None = None
    list_uid: Uid | None = None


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


class SyncStockUse(StockUse):
    # The list entry the phone already showed for "last one used", so it keeps its uid.
    entry_uid: Uid | None = None


class SyncStockMove(In):
    place_uid: Uid


class PriceIn(In):
    amount_cents: int = Field(gt=0, le=10_000_000)
    store_id: int | None = None
    chain_id: int | None = None
    seen_on: date | None = None
    discounted: bool = False
    source: Literal["manual", "receipt"] = "manual"
