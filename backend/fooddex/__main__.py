"""python -m fooddex migrate | seed | jobs

migrate: bring the database to the newest schema and add new starter item types and built-in chains.
seed:    add sample places, products and lists to an empty database (for trying it out).
jobs:    run the scheduled jobs that are due, once (for a cron job when FOODDEX_JOBS_ENABLED=false).
"""

import sys
from datetime import date, timedelta
from pathlib import Path

from sqlalchemy import select

from fooddex.config import Settings
from fooddex.db import Database
from fooddex.models import Aisle, ListEntry, Place, Product, ShoppingList, StockItem, Store, StoreChain


def migrate() -> None:
    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parent.parent
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "migrations"))
    cfg.set_main_option("sqlalchemy.url", Settings().database_url)
    command.upgrade(cfg, "head")
    from fooddex import households

    settings = Settings()
    households.update_all(Database(settings.database_url), settings)


def seed() -> None:
    """Sample data for the first household; makes one (owner set up later in the app) if there is none."""
    from fooddex import households

    settings = Settings()
    db = Database(settings.database_url)
    today = date.today()
    ids = db.household_ids()
    if not ids:
        with db.session(None) as s:
            ids = [households.create(s, settings).id]
    with db.session(ids[0]) as s:
        if s.scalar(select(Place.id)):
            print("Database is not empty, nothing added.")
            return
        places = {
            n: Place(name=n, icon=i, colour=c, position=k)
            for k, (n, i, c) in enumerate(
                [
                    ("Fridge", "milk", "sky"),
                    ("Freezer", "snow", "lilac"),
                    ("Pantry", "jar", "butter"),
                    ("Cellar", "wine", "rose"),
                    ("Spices", "leaf", "mint"),
                    ("Drinks", "bottle", "aqua"),
                ]
            )
        }
        s.add_all(places.values())
        groceries, hardware, ikea = (
            ShoppingList(name=n, position=k) for k, n in enumerate(["Groceries", "Hardware", "IKEA"])
        )
        s.add_all([groceries, hardware, ikea])
        s.flush()
        # The built-in Migros (python -m fooddex migrate) keeps its own aisles; the sample ones go on a new one.
        migros = s.scalar(select(StoreChain).where(StoreChain.name == "Migros"))
        sample_aisles = migros is None
        migros = migros or StoreChain(name="Migros", colour="butter")
        hw = StoreChain(name="Hardware store", colour="sky", kind="diy")
        s.add_all([migros, hw])
        s.flush()
        aisles = [
            ("Fruit and veg", ["Fruit", "Vegetables"]),
            ("Bakery", ["Bakery"]),
            ("Dairy and eggs", ["Dairy", "Cheese", "Eggs"]),
            ("Meat and fish", ["Meat", "Fish"]),
            ("Frozen", ["Frozen"]),
            ("Drinks", ["Drinks"]),
        ]
        for k, (name, cats) in enumerate(aisles if sample_aisles else []):
            s.add(Aisle(chain_id=migros.id, name=name, position=k, categories=cats))
        for k, (name, cats) in enumerate(
            [
                ("Fixings", ["Tools and garden"]),
                ("Paint", ["Tools and garden/Paint and varnish"]),
                ("Garden", ["Tools and garden/Garden supplies"]),
            ]
        ):
            s.add(Aisle(chain_id=hw.id, name=name, position=k, categories=cats))
        altstadt = Store(chain_id=migros.id, name="Altstadt")
        bahnhof = Store(chain_id=migros.id, name="Bahnhof")
        hw_branch = Store(chain_id=hw.id, name="Centre")
        s.add_all([altstadt, bahnhof, hw_branch])
        s.flush()
        groceries.stores = [altstadt, bahnhof]
        hardware.stores = [hw_branch]
        stock = [
            ("Greek yogurt 500 g", "Dairy", "cup", "Fridge", 1, 1),
            ("Spinach 200 g", "Vegetables", "leaf", "Fridge", 1, 2),
            ("Ham slices", "Meat", "meat", "Fridge", 1, 3),
            ("Whole milk 1 l", "Dairy", "milk", "Pantry", 2, 90),
            ("Coffee beans 1 kg", "Coffee and tea", "coffee", "Pantry", 1, None),
            ("Spaghetti 500 g", "Pasta", "pasta", "Pantry", 3, 400),
            ("Peas 500 g", "Frozen", "snow", "Freezer", 2, 200),
        ]
        for name, cat, icon, place, qty, days in stock:
            p = Product(name=name, category=cat, icon=icon, min_stock=1 if "Coffee" in name else 0)
            s.add(p)
            s.flush()
            s.add(
                StockItem(
                    product_id=p.id,
                    place_id=places[place].id,
                    quantity=qty,
                    expires_on=today + timedelta(days=days) if days else None,
                )
            )
        for name, note, cat in [
            ("Apples", "Gala, 1 kg", "Fruit"),
            ("Bread", "Zopf 500 g", "Bakery"),
            ("Butter", "250 g", "Dairy"),
        ]:
            s.add(ListEntry(list_id=groceries.id, name=name, note=note, category=cat))
        s.add(ListEntry(list_id=hardware.id, name="Wood screws", note="4×40, 100 pcs", category="Tools and garden"))
    print("Sample data added.")


def jobs() -> None:
    from zoneinfo import ZoneInfo

    import fooddex.api  # noqa: F401  (reminders, repeats and the other jobs register on import)
    from fooddex.jobs import run_due

    cfg = Settings()
    ran = run_due(Database(cfg.database_url), ZoneInfo(cfg.timezone))
    print(f"Ran: {', '.join(ran)}" if ran else "No job was due.")


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "migrate":
        migrate()
    elif cmd == "seed":
        seed()
    elif cmd == "jobs":
        jobs()
    else:
        print(__doc__)
        sys.exit(2)


if __name__ == "__main__":
    main()
