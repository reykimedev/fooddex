from datetime import UTC, date, datetime
from uuid import uuid4

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    false,
    true,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from fooddex.db import Base


def now() -> datetime:
    return datetime.now(UTC)


def new_uid() -> str:
    return str(uuid4())


class Household(Base):
    """A home whose members share places, stock, lists and stores. One server can hold many.

    Each household has its own copy of the starter data (items, categories, chains, brands), added when it
    is made; nothing it writes is seen by another household (scoping: fooddex.db).
    """

    __tablename__ = "households"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), default="Home")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Owned:
    """A row that belongs to one household. Queries in a household's session only see its own rows,
    and new rows get its id (fooddex.db)."""

    household_id: Mapped[int] = mapped_column(ForeignKey("households.id", ondelete="CASCADE"), index=True)


class Synced(Owned):
    """A row the apps keep a copy of for offline use (fooddex.sync).

    `uid` names the row everywhere, also before the server has seen it (the phone makes it when offline).
    `rev` is the household change counter at the row's last write.
    `stamps` holds, per column, when its value was last changed (ms since 1970, on the phone's clock for a
    change made there); "*" is when the row was made. A change older than a column's stamp leaves it alone.
    """

    uid: Mapped[str] = mapped_column(String(36), unique=True, default=new_uid)
    rev: Mapped[int] = mapped_column(Integer, default=0, server_default="0", index=True)
    stamps: Mapped[dict[str, int]] = mapped_column(JSON, default=dict, server_default="{}")


class Place(Synced, Base):
    """A fridge, a shelf or a labelled box. Boxes sit inside a place (parent)."""

    __tablename__ = "places"
    # Unique within a household.
    __table_args__ = (UniqueConstraint("household_id", "label_code", name="uq_places_household_label_code"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    kind: Mapped[str] = mapped_column(String(20), default="place")  # place | box
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("places.id", ondelete="CASCADE"))
    icon: Mapped[str] = mapped_column(String(40), default="jar")
    colour: Mapped[str] = mapped_column(String(20), default="mint")
    # Printed QR code or NFC tag on a box; scanning it opens the box.
    label_code: Mapped[str | None] = mapped_column(String(64))
    check_every_days: Mapped[int | None] = mapped_column(Integer)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    position: Mapped[int] = mapped_column(Integer, default=0)


class ItemType(Synced, Base):
    """A generic item: Milk, Mustard, Toilet paper. Scanned products belong to one; list entries name one.

    Starter types come from fooddex.catalog and keep their `key`; the household adds its own (key None).
    Restock rule for the whole type: every product of the type counts together ("2 milk of any kind").
    """

    __tablename__ = "item_types"
    # Unique within a household.
    __table_args__ = (UniqueConstraint("household_id", "key", name="uq_item_types_household_key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str | None] = mapped_column(String(60))
    name_en: Mapped[str] = mapped_column(String(80))
    name_de: Mapped[str] = mapped_column(String(80))
    category: Mapped[str] = mapped_column(String(60), default="Other")
    # A sub-category of `category` ("Sauces/Pasta sauces"), by key; None: the category itself.
    subcategory: Mapped[str | None] = mapped_column(String(60))
    icon: Mapped[str | None] = mapped_column(String(40))
    colour: Mapped[str | None] = mapped_column(String(20))
    # Open Food Facts category tags this type covers, most specific first ("en:mustards").
    off_tags: Mapped[list[str]] = mapped_column(JSON, default=list)
    # The household's own tags to group and filter by ("Raclette", "BBQ", "Cleaning"), as typed.
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]")
    # Starter tags from the catalog, the main one first: [{"key": "pasta", "en": "Pasta", "de": "Teigwaren"}].
    # The main tag groups the item; the others also list it under their filter chip.
    catalog_tags: Mapped[list[dict]] = mapped_column(JSON, default=list, server_default="[]")
    # Other names search finds it by, German and English ("Carolina-Reis", "Hörnli").
    aliases: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]")
    # More names the household gave it ("Znüniguetzli"); catalog updates leave them alone.
    own_aliases: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]")

    @property
    def other_names(self) -> list[str]:
        return [*(self.own_aliases or []), *(self.aliases or [])]

    min_stock: Mapped[float] = mapped_column(Float, default=0)
    # Restock by fill level: when all its products together, the open one counted by how full it is,
    # come to this percent of one package (20: the last bottle is a fifth full). 0: off (#92).
    min_fill: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # Comes back on a schedule, not when stock runs out (#51): "bread every week", "water filter every
    # 2 months". On `repeat_next` the job puts it on its list and moves the date on. `repeat_every` 0: off.
    repeat_every: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    repeat_unit: Mapped[str] = mapped_column(String(5), default="week", server_default="week")  # day | week | month
    repeat_next: Mapped[date | None] = mapped_column(Date)
    # On by default: when the last one of any kind is used, the type goes on the list.
    auto_list: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    list_id: Mapped[int | None] = mapped_column(ForeignKey("shopping_lists.id", ondelete="SET NULL"))
    # The one we usually buy: list entries for the type link to it.
    preferred_product_id: Mapped[int | None] = mapped_column(
        ForeignKey("products.id", ondelete="SET NULL", use_alter=True, name="fk_item_types_preferred_product")
    )
    # Frozen peas are frozen: frozen and tinned items sort into those aisles (see FORMS in fooddex.off).
    form: Mapped[str | None] = mapped_column(String(10))
    # Starter types are hidden instead of deleted, so an update does not bring them back.
    hidden: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Starred by the household: shown on Home and offered on the shopping list.
    favourite: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # The unit this item was last put on a list in (6 pcs, 1 kg): the next entry starts with it.
    unit: Mapped[str | None] = mapped_column(String(12))
    # Days an opened package keeps (milk 4); its products follow unless they have their own (fooddex.opened).
    opened_days: Mapped[int | None] = mapped_column(Integer)
    # The household changed this starter item: catalog updates leave its names, icon and the rest alone.
    customised: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # How often it was put on a list, so the household's own items can be ranked for the starter catalog.
    times_listed: Mapped[int] = mapped_column(Integer, default=0, server_default="0")

    products: Mapped[list["Product"]] = relationship(
        back_populates="type", foreign_keys="Product.type_id", order_by="Product.name"
    )


class Product(Synced, Base):
    __tablename__ = "products"
    # Unique within a household.
    __table_args__ = (UniqueConstraint("household_id", "barcode", name="uq_products_household_barcode"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    barcode: Mapped[str | None] = mapped_column(String(32), index=True)
    brand: Mapped[str | None] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(60), default="Other")
    icon: Mapped[str | None] = mapped_column(String(40))
    colour: Mapped[str | None] = mapped_column(String(20))
    image_url: Mapped[str | None] = mapped_column(String(500))
    # Restock: when stock falls to this, the product goes on its list.
    min_stock: Mapped[float] = mapped_column(Float, default=0)
    # Restock by fill level: the open one counted by how full it is (see ItemType.min_fill). 0: off.
    min_fill: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # Put it on the shopping list when the last one is used (or the minimum is reached).
    auto_list: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    list_id: Mapped[int | None] = mapped_column(ForeignKey("shopping_lists.id", ondelete="SET NULL"))
    source: Mapped[str] = mapped_column(String(20), default="manual")  # manual | off
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    # Its generic item. With a type, min_stock and auto_list above are the rule for this exact product.
    type_id: Mapped[int | None] = mapped_column(ForeignKey("item_types.id", ondelete="SET NULL"), index=True)
    # From Open Food Facts, editable. Package size as a number: 1000 ml, 265 g.
    package_amount: Mapped[float | None] = mapped_column(Float)
    package_unit: Mapped[str | None] = mapped_column(String(16))
    # Pieces in one pack (a 6-pack of 1.5 l bottles: 6, package size 1.5 l). Null: sold one by one.
    pack_count: Mapped[int | None] = mapped_column(Integer)
    off_categories: Mapped[list[str]] = mapped_column(JSON, default=list)
    labels: Mapped[list[str]] = mapped_column(JSON, default=list)  # en:organic, en:vegan, ...
    allergens: Mapped[list[str]] = mapped_column(JSON, default=list)  # en:milk, en:gluten, ...
    traces: Mapped[list[str]] = mapped_column(JSON, default=list)
    # Per 100 g or ml: energy_kcal, fat, saturated_fat, carbohydrates, sugars, fiber, proteins, salt.
    nutrition: Mapped[dict] = mapped_column(JSON, default=dict)
    nutriscore: Mapped[str | None] = mapped_column(String(1))
    nova: Mapped[int | None] = mapped_column(Integer)
    storage: Mapped[str | None] = mapped_column(Text)
    # Days an opened package keeps; empty: its item's rule, else what `storage` says (fooddex.opened).
    opened_days: Mapped[int | None] = mapped_column(Integer)
    form: Mapped[str | None] = mapped_column(
        String(10)
    )  # fresh | chilled | frozen | tinned | dried  # "Keep refrigerated. Use within 3 days of opening."
    # Everything else Open Food Facts sent, kept for later use.
    off_data: Mapped[dict] = mapped_column(JSON, default=dict)
    # Its brand (from `brand` or Open Food Facts). The brand's store rules apply unless `sold_anywhere`.
    brand_id: Mapped[int | None] = mapped_column(ForeignKey("brands.id", ondelete="SET NULL"), index=True)
    sold_anywhere: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Starred by the household: shown on Home and offered on the shopping list.
    favourite: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())

    stock: Mapped[list["StockItem"]] = relationship(back_populates="product", cascade="all, delete-orphan")
    type: Mapped[ItemType | None] = relationship(back_populates="products", foreign_keys=[type_id])
    brand_ref: Mapped["Brand | None"] = relationship()


class StockItem(Synced, Base):
    """One batch of a product in one place (own expiry date)."""

    __tablename__ = "stock_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    place_id: Mapped[int] = mapped_column(ForeignKey("places.id", ondelete="CASCADE"), index=True)
    quantity: Mapped[float] = mapped_column(Float, default=1)
    unit: Mapped[str] = mapped_column(String(16), default="pcs")
    expires_on: Mapped[date | None] = mapped_column(Date)
    opened_on: Mapped[date | None] = mapped_column(Date)
    added_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    # One package's size in this batch ("500 g"), from the product unless set; another size is another batch.
    package_amount: Mapped[float | None] = mapped_column(Float)
    package_unit: Mapped[str | None] = mapped_column(String(16))
    # How full the package in use is, 0-100; empty = full or not tracked. Using one up clears it.
    fill_percent: Mapped[int | None] = mapped_column(Integer)

    product: Mapped[Product] = relationship(back_populates="stock")
    place: Mapped[Place] = relationship()


class ProductHistory(Synced, Base):
    """A product the household has had, kept apart from stock: having a history entry says nothing about stock.

    Made the first time a product is put in stock, ticked off a list, rated or flagged (and, for products
    from before, by migration 0014). `never_buy` is one flag for the whole household that anyone can set, rated or not.
    """

    __tablename__ = "product_history"
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), unique=True)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    # The last time it was put in stock, and how often (a top-up counts too).
    last_added_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    times_added: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # The last time it was ticked off a shopping list (an entry for this exact product).
    last_bought_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    never_buy: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    never_buy_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    never_buy_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    product: Mapped[Product] = relationship()
    ratings: Mapped[list["ProductRating"]] = relationship(
        cascade="all, delete-orphan", order_by="ProductRating.updated_at.desc()"
    )


class ProductRating(Synced, Base):
    """One household member's own rating (1-5) and short taste note on a product. Both are optional."""

    __tablename__ = "product_ratings"
    __table_args__ = (UniqueConstraint("history_id", "user_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    history_id: Mapped[int] = mapped_column(ForeignKey("product_history.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    stars: Mapped[int | None] = mapped_column(Integer)
    note: Mapped[str | None] = mapped_column(String(200))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    user: Mapped["User"] = relationship()


class OffShare(Owned, Base):
    """A product a household member shared with Open Food Facts (opt-in, after seeing what is sent).

    One per product: what went out and when, so the app stops offering it. Online only.
    """

    __tablename__ = "off_shares"
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), unique=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    shared_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    # Exactly the fields that were sent (barcode, name, brand, quantity, lang), and whether the photo went too.
    sent: Mapped[dict] = mapped_column(JSON, default=dict)
    photo_sent: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())


class OffAccount(Owned, Base):
    """A member's own Open Food Facts login, for sharing products under their name. Server only: the
    password is sealed with the server key (fooddex.vault) and never sent back to an app."""

    __tablename__ = "off_accounts"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), unique=True)
    username: Mapped[str] = mapped_column(String(100))
    password_sealed: Mapped[str] = mapped_column(Text)
    connected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class ShoppingList(Synced, Base):
    """Groceries, Hardware, IKEA: each list has the stores it is shopped at."""

    __tablename__ = "shopping_lists"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(60))
    position: Mapped[int] = mapped_column(Integer, default=0)
    # Pick the nearest of the list's stores from the phone's or browser's location.
    auto_store: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())

    stores: Mapped[list["Store"]] = relationship(secondary="list_stores", order_by="Store.name")
    entries: Mapped[list["ListEntry"]] = relationship(cascade="all, delete-orphan", order_by="ListEntry.id")


class StoreChain(Synced, Base):
    """Migros, Coop, IKEA: the aisles every branch starts from."""

    __tablename__ = "store_chains"
    # Unique within a household.
    __table_args__ = (
        UniqueConstraint("household_id", "name", name="uq_store_chains_household_name"),
        UniqueConstraint("household_id", "builtin_key", name="uq_store_chains_household_builtin_key"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    colour: Mapped[str] = mapped_column(String(20), default="mint")
    # Set on the chains Fooddex ships (fooddex/stores_ch.json): "migros", "coop", ... None for the household's own.
    builtin_key: Mapped[str | None] = mapped_column(String(40))
    # supermarket | discounter | convenience | department | drugstore | diy | online | specialty
    kind: Mapped[str] = mapped_column(String(20), default="supermarket", server_default="supermarket")
    # Its shop on the web, for "check on their site" (search URL; {q} is replaced by the item).
    website: Mapped[str | None] = mapped_column(String(200))
    # Fooddex ships newer aisles for this chain, but the household changed its own: the app offers them.
    new_layout: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())

    stores: Mapped[list["Store"]] = relationship(back_populates="chain", order_by="Store.name")


class Store(Synced, Base):
    """One branch (or a store without a chain). Uses its chain's aisles unless it has its own."""

    __tablename__ = "stores"
    id: Mapped[int] = mapped_column(primary_key=True)
    chain_id: Mapped[int | None] = mapped_column(ForeignKey("store_chains.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    own_aisles: Mapped[bool] = mapped_column(Boolean, default=False)
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    # As found by the address search (or typed); the position above is what location pick uses.
    address: Mapped[str | None] = mapped_column(String(200))

    chain: Mapped[StoreChain | None] = relationship(back_populates="stores")


class ListStore(Base):
    __tablename__ = "list_stores"
    list_id: Mapped[int] = mapped_column(ForeignKey("shopping_lists.id", ondelete="CASCADE"), primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("stores.id", ondelete="CASCADE"), primary_key=True)


class Aisle(Synced, Base):
    """An aisle in walking order, owned by a chain or by one branch, with the categories and tags found there.

    `categories` also holds keys of sub-categories: Pasta sauces next to the pasta, the other sauces elsewhere.
    """

    __tablename__ = "aisles"
    id: Mapped[int] = mapped_column(primary_key=True)
    chain_id: Mapped[int | None] = mapped_column(ForeignKey("store_chains.id", ondelete="CASCADE"), index=True)
    store_id: Mapped[int | None] = mapped_column(ForeignKey("stores.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(60))
    position: Mapped[int] = mapped_column(Integer, default=0)
    categories: Mapped[list[str]] = mapped_column(JSON, default=list)
    # The household's item tags found here ("BBQ", "Asian"): an item with one goes here before its category does.
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]")
    # Item names in the order the household walks past them (services.item_key); others come after them.
    item_order: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]")


class ItemPlacement(Synced, Base):
    """One item that sits somewhere else than its category, in a chain or in one branch."""

    __tablename__ = "item_placements"
    id: Mapped[int] = mapped_column(primary_key=True)
    chain_id: Mapped[int | None] = mapped_column(ForeignKey("store_chains.id", ondelete="CASCADE"), index=True)
    store_id: Mapped[int | None] = mapped_column(ForeignKey("stores.id", ondelete="CASCADE"), index=True)
    # Lower-case item name, so a typed list entry and a scanned product match the same way.
    item: Mapped[str] = mapped_column(String(160))
    aisle_name: Mapped[str] = mapped_column(String(60))


class ListEntry(Synced, Base):
    __tablename__ = "list_entries"
    id: Mapped[int] = mapped_column(primary_key=True)
    list_id: Mapped[int] = mapped_column(ForeignKey("shopping_lists.id", ondelete="CASCADE"), index=True)
    # The exact product wanted. None on a typed entry means any product of the type.
    product_id: Mapped[int | None] = mapped_column(ForeignKey("products.id", ondelete="SET NULL"))
    type_id: Mapped[int | None] = mapped_column(ForeignKey("item_types.id", ondelete="SET NULL"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    # Frozen or tinned spinach: decides the aisle before the category does.
    form: Mapped[str | None] = mapped_column(String(10))
    # Wanted labels, as Open Food Facts tags: en:organic, en:no-lactose, ...
    labels: Mapped[list[str]] = mapped_column(JSON, default=list)
    note: Mapped[str] = mapped_column(Text, default="")
    category: Mapped[str] = mapped_column(String(60), default="Other")
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    reason: Mapped[str] = mapped_column(String(20), default="manual")  # manual | used_up | restock | repeat
    # Only sold at this chain: shopping elsewhere, it waits in an "Only at ..." group at the end.
    chain_id: Mapped[int | None] = mapped_column(ForeignKey("store_chains.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    # How many, in unit (pcs, pack, g, kg, ml, l). None: "some".
    amount: Mapped[float | None] = mapped_column(Float)
    unit: Mapped[str | None] = mapped_column(String(12))

    chain: Mapped["StoreChain | None"] = relationship()
    type: Mapped[ItemType | None] = relationship()
    product: Mapped[Product | None] = relationship()


class User(Owned, Base):
    """A household member. The first one (owner) is created at setup; others join by invite link."""

    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(40), unique=True)
    display_name: Mapped[str] = mapped_column(String(60))
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(20), default="member")  # owner | member
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class AuthSession(Base):
    """A signed-in browser or phone. Only the SHA-256 of the token is stored."""

    __tablename__ = "auth_sessions"
    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    client: Mapped[str] = mapped_column(String(20), default="web")  # web | app
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    user: Mapped[User] = relationship()


class Invite(Owned, Base):
    __tablename__ = "invites"
    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class JobRun(Base):
    """When a scheduled server job last ran (fooddex.jobs). The lease lets one runner at a time take it."""

    __tablename__ = "job_runs"
    name: Mapped[str] = mapped_column(String(40), primary_key=True)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_ok: Mapped[bool] = mapped_column(Boolean, default=True)
    last_error: Mapped[str | None] = mapped_column(Text)
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Reminder(Synced, Base):
    """Something one member should hear about (fooddex.reminders): out of it, running low, use it soon,
    gone off, or a place check that is due. `key` names the thing, so the same one is never made twice.

    Open while the reason lasts; `resolved_at` once it is gone (restocked, eaten, checked). It comes back
    if the reason does. `notified_at`: a phone showed it. `dismissed_at`: the member put it away.
    Synced (#260): the phones work reminders out themselves and need the member's dismissals.
    """

    __tablename__ = "reminders"
    __table_args__ = (UniqueConstraint("user_id", "key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    key: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(20))  # out | low | expiring | expired | check
    title: Mapped[str] = mapped_column(String(200))
    # What the texts and a tap need: place, days left, how many, product / item / place id.
    detail: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    dismissed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ReminderSettings(Synced, Base):
    """One member's reminder switches. No row: everything on, default times."""

    __tablename__ = "reminder_settings"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    kinds: Mapped[list[str]] = mapped_column(JSON, default=list)
    # "Use soon" this many days before the best-before date.
    expiring_days: Mapped[int] = mapped_column(Integer, default=2)
    # Local times "HH:MM". No notifications from quiet_from to quiet_until (may span midnight).
    quiet_from: Mapped[str | None] = mapped_column(String(5))
    quiet_until: Mapped[str | None] = mapped_column(String(5))
    # Set: one summary a day at this local time instead of each reminder as it comes.
    digest_at: Mapped[str | None] = mapped_column(String(5))
    last_digest_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class LoyaltyCard(Synced, Base):
    """A store card (Cumulus, Supercard, IKEA Family) shown as its barcode at the till (#55).

    The member's own, or shared with the household. The number is personal data: it stays on the server
    and the member's phones, never sent anywhere else. Synced (#261), but only to who may see it
    (fooddex.sync.PRIVATE): a card that stops being shared leaves the other members' phones.
    """

    __tablename__ = "loyalty_cards"
    id: Mapped[int] = mapped_column(primary_key=True)
    # Who added it; None once that member is gone (a shared card stays for the others).
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    chain_id: Mapped[int | None] = mapped_column(ForeignKey("store_chains.id", ondelete="SET NULL"))
    chain: Mapped["StoreChain | None"] = relationship()
    number: Mapped[str] = mapped_column(String(80))
    # How the till reads it: ean13 | code128 | qr.
    format: Mapped[str] = mapped_column(String(10), default="code128")
    shared: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class SyncState(Base):
    """One row per household: its change counter. Writers lock it, so revs become visible in order."""

    __tablename__ = "sync_state"
    household_id: Mapped[int] = mapped_column(ForeignKey("households.id", ondelete="CASCADE"), primary_key=True)
    rev: Mapped[int] = mapped_column(Integer, default=0)
    # Tombstones up to this rev are gone; a phone that last synced before it reloads everything.
    purged_rev: Mapped[int] = mapped_column(Integer, default=0)


class SyncTombstone(Owned, Base):
    """A deleted synced row, kept for a while so every phone learns about the delete."""

    __tablename__ = "sync_tombstones"
    uid: Mapped[str] = mapped_column(String(36), primary_key=True)
    kind: Mapped[str] = mapped_column(String(40))  # the sync name: entries, stock, ...
    rev: Mapped[int] = mapped_column(Integer, index=True)
    deleted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class SyncAlias(Owned, Base):
    """A uid a phone made that the server merged into an existing row (two people added "Milk")."""

    __tablename__ = "sync_aliases"
    uid: Mapped[str] = mapped_column(String(36), primary_key=True)
    target_uid: Mapped[str] = mapped_column(String(36))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class SyncAction(Owned, Base):
    """A queued change a phone sent, kept so a resend after a lost answer is not applied twice."""

    __tablename__ = "sync_actions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    type: Mapped[str] = mapped_column(String(40))
    result: Mapped[dict] = mapped_column(JSON)
    applied_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class Price(Synced, Base):
    """One price the household saw: an estimate, never a fixed price. Prices differ per store."""

    __tablename__ = "prices"
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    # A branch, or only its chain ("Migros" in general). Neither: store unknown.
    store_id: Mapped[int | None] = mapped_column(ForeignKey("stores.id", ondelete="SET NULL"))
    chain_id: Mapped[int | None] = mapped_column(ForeignKey("store_chains.id", ondelete="SET NULL"))
    # In Rappen, so sums never round wrong.
    amount_cents: Mapped[int] = mapped_column(Integer)
    currency: Mapped[str] = mapped_column(String(3), default="CHF")
    seen_on: Mapped[date] = mapped_column(Date)
    discounted: Mapped[bool] = mapped_column(Boolean, default=False)
    source: Mapped[str] = mapped_column(String(20), default="manual")  # manual | receipt
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class OpenPrice(Base):
    """A cached price from Open Prices (Open Food Facts, ODbL).

    Kept apart from the household's own prices and never synced or published, so the ODbL data and
    the household's data stay separate.
    """

    __tablename__ = "open_prices"
    id: Mapped[int] = mapped_column(primary_key=True)  # the price id at Open Prices
    barcode: Mapped[str] = mapped_column(String(32), index=True)
    amount_cents: Mapped[int] = mapped_column(Integer)
    currency: Mapped[str] = mapped_column(String(3))
    seen_on: Mapped[date] = mapped_column(Date)
    discounted: Mapped[bool] = mapped_column(Boolean, default=False)
    # Shop as Open Prices names it (OpenStreetMap brand, else name), e.g. "Migros".
    shop: Mapped[str | None] = mapped_column(String(120))
    city: Mapped[str | None] = mapped_column(String(120))
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class OpenPriceFetch(Base):
    """When a barcode was last asked at Open Prices, so we ask at most once a week."""

    __tablename__ = "open_price_fetches"
    barcode: Mapped[str] = mapped_column(String(32), primary_key=True)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class OffProduct(Base):
    """What Open Food Facts said about a barcode, shared by every household on the server.

    A scan copies it into the household's own product, so a household's fixes never change it. Only the
    server writes it (fooddex.off_cache). `info` is None when Open Food Facts didn't know the barcode.
    """

    __tablename__ = "off_products"
    barcode: Mapped[str] = mapped_column(String(32), primary_key=True)
    info: Mapped[dict | None] = mapped_column(JSON)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Category(Synced, Base):
    """A category items group and sort under: Dairy, Drinks, or one the household made.

    Products, item types, list entries and aisles name a category by its `key` (the English name it was
    made with), so renaming only changes `name_de`/`name_en`. Starter categories (`starter`) come from
    fooddex.categories and are hidden instead of deleted. Every category name stored anywhere has a row:
    a new one typed in the app becomes the household's own (see fooddex.categories.ensure).

    A row with a `parent` is a sub-category; its key starts with the parent's ("Sauces/Pasta sauces").
    Only item types and aisles name sub-categories, everything else names the category.
    """

    __tablename__ = "categories"
    # Unique within a household.
    __table_args__ = (UniqueConstraint("household_id", "key", name="uq_categories_household_key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(60))
    # The key of the category this is a sub-category of; None for a category.
    parent: Mapped[str | None] = mapped_column(String(60))
    name_en: Mapped[str] = mapped_column(String(60))
    name_de: Mapped[str] = mapped_column(String(60))
    icon: Mapped[str | None] = mapped_column(String(40))
    colour: Mapped[str | None] = mapped_column(String(20))
    # Order in the app and in a list without a store (a store's aisles decide there).
    position: Mapped[int] = mapped_column(Integer, default=0)
    starter: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    hidden: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # The household changed this starter category's names, icon or colour: updates leave them alone.
    customised: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())


class BuiltinChainSeen(Owned, Base):
    """A built-in chain that was added once. Deleting it then sticks: updates never bring it back."""

    __tablename__ = "builtin_chains_seen"
    household_id: Mapped[int] = mapped_column(
        ForeignKey("households.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    key: Mapped[str] = mapped_column(String(40), primary_key=True)
    added_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Brand(Synced, Base):
    """A brand on the pack (Naturaplan, M-Classic). Its store rules say where its products are sold."""

    __tablename__ = "brands"
    # Unique within a household.
    __table_args__ = (
        UniqueConstraint("household_id", "name", name="uq_brands_household_name"),
        UniqueConstraint("household_id", "builtin_key", name="uq_brands_household_builtin_key"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    # Open Food Facts brands tag ("naturaplan"), how scanned products find their brand.
    off_tag: Mapped[str | None] = mapped_column(String(120), index=True)
    # Set on the brands Fooddex ships (fooddex/brands_ch.json).
    builtin_key: Mapped[str | None] = mapped_column(String(40))


class StoreRule(Synced, Base):
    """Where something is (not) sold: one chain or one branch, one subject, one kind.

    Subject: a brand, a product, an item type, an item name (`item`, as item_key) or an Open Food Facts
    category (`off_tag`, e.g. en:alcoholic-beverages). Kind: `only` (sold only at these chains or branches),
    `never` (not sold there) or `out_today` (not there on this trip; expires after a day).
    A branch follows its chain's rules and adds its own.
    """

    __tablename__ = "store_rules"
    id: Mapped[int] = mapped_column(primary_key=True)
    chain_id: Mapped[int | None] = mapped_column(ForeignKey("store_chains.id", ondelete="CASCADE"), index=True)
    store_id: Mapped[int | None] = mapped_column(ForeignKey("stores.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(10))  # only | never | out_today
    brand_id: Mapped[int | None] = mapped_column(ForeignKey("brands.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[int | None] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    type_id: Mapped[int | None] = mapped_column(ForeignKey("item_types.id", ondelete="CASCADE"), index=True)
    item: Mapped[str | None] = mapped_column(String(160))
    off_tag: Mapped[str | None] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Purchase(Owned, Base):
    """Something ticked off in a store: where it was bought, for "where to get it"."""

    __tablename__ = "purchases"
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("stores.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[int | None] = mapped_column(ForeignKey("products.id", ondelete="SET NULL"), index=True)
    type_id: Mapped[int | None] = mapped_column(ForeignKey("item_types.id", ondelete="SET NULL"), index=True)
    item: Mapped[str] = mapped_column(String(160))
    bought_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
