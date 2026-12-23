from sqlalchemy import select

from fooddex import create_app
from fooddex.builtin_stores import CHAINS, sync_builtin_chains
from fooddex.categories import STARTER, sub_key
from fooddex.config import Settings
from fooddex.models import Aisle, StoreChain
from tests.conftest import OWNER, TEST_DB

CATEGORIES_IN_CATALOG = {c["key"] for c in STARTER} | {sub_key(c["key"], x["key"]) for c in STARTER for x in c["subs"]}


def make_app():
    return create_app(
        Settings(database_url=TEST_DB, off_enabled=False, off_builtin=False, open_prices_enabled=False),
        create_tables=True,
    )


def db(app):
    return app.extensions["fooddex_db"]


def test_new_household_gets_every_builtin_chain_with_aisles():
    app = make_app()
    with db(app).session(1) as s:
        chains = {c.builtin_key: c for c in s.scalars(select(StoreChain))}
        assert set(chains) == {c["key"] for c in CHAINS}
        migros = chains["migros"]
        assert migros.name == "Migros" and migros.kind == "supermarket"
        aisles = s.scalars(select(Aisle).where(Aisle.chain_id == migros.id).order_by(Aisle.position)).all()
        assert aisles[0].name == "Fruit and vegetables" and len(aisles) == 26
        assert chains["migros-online"].kind == "online"


def test_api_shows_builtins_and_they_stay_deleted():
    app = make_app()
    c = app.test_client()
    c.environ_base["HTTP_X_FOODDEX"] = "1"
    assert c.post("/api/auth/setup", json=OWNER).status_code == 201
    chains = c.get("/api/chains").get_json()["chains"]
    coop = next(ch for ch in chains if ch["builtin_key"] == "coop")
    assert coop["kind"] == "supermarket"
    assert c.patch(f"/api/chains/{coop['id']}", json={"name": "Coop Bahnhofstrasse"}).status_code == 200
    denner = next(ch for ch in chains if ch["builtin_key"] == "denner")
    assert c.delete(f"/api/chains/{denner['id']}").status_code == 204
    with db(app).session(1) as s:
        assert sync_builtin_chains(s) == 0
    names = {ch["name"] for ch in c.get("/api/chains").get_json()["chains"]}
    assert "Denner" not in names and "Coop Bahnhofstrasse" in names and "Coop" not in names
    # "Add the Swiss chains again" brings Denner back with its aisles; the renamed Coop stays as it is.
    assert c.post("/api/chains/builtin").get_json() == {"added": 1}
    chains = c.get("/api/chains").get_json()["chains"]
    names = [ch["name"] for ch in chains]
    assert names.count("Denner") == 1 and "Coop" not in names and len(chains) == len(CHAINS)
    assert c.post("/api/chains/builtin").get_json() == {"added": 0}


def test_own_chain_with_the_same_name_becomes_the_builtin():
    app = create_app(
        Settings(
            database_url=TEST_DB,
            off_enabled=False,
            off_builtin=False,
            open_prices_enabled=False,
            builtin_stores=False,
        ),
        create_tables=True,
    )
    with db(app).session(1) as s:
        own = StoreChain(name="migros", colour="sky")
        s.add(own)
        s.flush()
        s.add(Aisle(chain_id=own.id, name="Mine", position=0, categories=["Dairy"]))
        added = sync_builtin_chains(s)
        assert added == len(CHAINS) - 1
        s.refresh(own)
        assert own.builtin_key == "migros" and own.colour == "sky"
        assert [a.name for a in s.scalars(select(Aisle).where(Aisle.chain_id == own.id))] == ["Mine"]


def test_builtin_list_is_well_formed():
    keys = [c["key"] for c in CHAINS]
    assert len(keys) == len(set(keys))
    assert len({c["name"].lower() for c in CHAINS}) == len(CHAINS)
    for c in CHAINS:
        assert c["colour"] in {"mint", "lilac", "butter", "sky", "rose", "aqua", "green", "grey"}
        used = [k for _, cats in c["aisles"] for k in cats]
        assert set(used) <= CATEGORIES_IN_CATALOG and len(used) == len(set(used)), c["key"]
        names = [name.lower() for name, _ in c["aisles"]]
        assert len(names) == len(set(names)), c["key"]
