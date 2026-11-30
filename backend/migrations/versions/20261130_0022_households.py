"""households: one server, many households (household_id on every household row)

The data already there becomes household 1 ("Home"). Keys that were unique on the whole server
(box label codes, item and category keys, barcodes, chain and brand names) become unique per household.
The change counter (sync_state) and the built-in chains a household has seen are kept per household.

Revision ID: 0022
Revises: 0021
"""

import sqlalchemy as sa
from alembic import op

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None

OWNED = [
    "places",
    "item_types",
    "products",
    "stock_items",
    "product_history",
    "product_ratings",
    "shopping_lists",
    "store_chains",
    "stores",
    "aisles",
    "item_placements",
    "list_entries",
    "users",
    "invites",
    "sync_tombstones",
    "sync_aliases",
    "sync_actions",
    "prices",
    "categories",
    "brands",
    "store_rules",
    "purchases",
    "off_shares",
]
# Columns unique on the whole server until now; from here unique within a household.
PER_HOUSEHOLD = {
    "places": ["label_code"],
    "item_types": ["key"],
    "products": ["barcode"],
    "store_chains": ["name", "builtin_key"],
    "categories": ["key"],
    "brands": ["name", "builtin_key"],
}


def _sqlite() -> bool:
    return op.get_bind().dialect.name == "sqlite"


def upgrade() -> None:
    op.create_table(
        "households",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    conn = op.get_bind()
    has_data = any(conn.exec_driver_sql(f"SELECT 1 FROM {t} LIMIT 1").first() for t in [*OWNED, "builtin_chains_seen"])
    if has_data:
        conn.execute(sa.text("INSERT INTO households (id, name, created_at) VALUES (1, 'Home', CURRENT_TIMESTAMP)"))
        if not _sqlite():
            conn.exec_driver_sql("SELECT setval(pg_get_serial_sequence('households', 'id'), 1)")

    for table in OWNED:
        with op.batch_alter_table(table) as b:
            b.add_column(sa.Column("household_id", sa.Integer(), nullable=True))
        if has_data:
            conn.exec_driver_sql(f"UPDATE {table} SET household_id = 1")
        _own(table, PER_HOUSEHOLD.get(table, []))

    _builtin_chains_seen(has_data)
    _sync_state(has_data)


def _own(table: str, unique_cols: list[str]) -> None:
    """household_id NOT NULL + index + foreign key; the table's single-column uniques become per household."""
    bind = op.get_bind()
    insp = sa.inspect(bind)
    old_uniques = [
        u
        for u in insp.get_unique_constraints(table)
        if len(u["column_names"]) == 1 and u["column_names"][0] in unique_cols
    ]
    old_indexes = [
        i
        for i in insp.get_indexes(table)
        if i["unique"]
        and not i.get("duplicates_constraint")
        and len(i["column_names"]) == 1
        and i["column_names"][0] in unique_cols
    ]
    copy_from = None
    if _sqlite():
        # SQLite's unique constraints have no names to drop: rebuild the table from a copy without them.
        meta = sa.MetaData()
        copy_from = sa.Table(table, meta, autoload_with=bind)
        for c in list(copy_from.constraints):
            if isinstance(c, sa.UniqueConstraint) and [col.name for col in c.columns] in [[u] for u in unique_cols]:
                copy_from.constraints.discard(c)
        for ix in list(copy_from.indexes):
            if ix.unique and [col.name for col in ix.columns] in [[u] for u in unique_cols]:
                copy_from.indexes.discard(ix)
    else:
        for u in old_uniques:
            op.drop_constraint(u["name"], table, type_="unique")
        for i in old_indexes:
            op.drop_index(i["name"], table_name=table)
    kwargs = {"recreate": "always", "copy_from": copy_from} if copy_from is not None else {}
    with op.batch_alter_table(table, **kwargs) as b:
        b.alter_column("household_id", existing_type=sa.Integer(), nullable=False)
        b.create_index(f"ix_{table}_household_id", ["household_id"], unique=False)
        b.create_foreign_key(f"fk_{table}_household_id", "households", ["household_id"], ["id"], ondelete="CASCADE")
        for col in unique_cols:
            b.create_unique_constraint(f"uq_{table}_household_{col}", ["household_id", col])
        # products.barcode keeps its plain index for scans.
        for i in old_indexes:
            if i["name"].startswith("ix_"):
                b.create_index(i["name"], i["column_names"], unique=False)


def _builtin_chains_seen(has_data: bool) -> None:
    op.create_table(
        "builtin_chains_seen_new",
        sa.Column("household_id", sa.Integer(), nullable=False),
        sa.Column("key", sa.String(length=40), nullable=False),
        sa.Column("added_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["household_id"], ["households.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("household_id", "key"),
    )
    if has_data:
        op.execute(
            "INSERT INTO builtin_chains_seen_new (household_id, key, added_at) "
            "SELECT 1, key, added_at FROM builtin_chains_seen"
        )
    op.drop_table("builtin_chains_seen")
    op.rename_table("builtin_chains_seen_new", "builtin_chains_seen")
    op.create_index("ix_builtin_chains_seen_household_id", "builtin_chains_seen", ["household_id"], unique=False)


def _sync_state(has_data: bool) -> None:
    op.create_table(
        "sync_state_new",
        sa.Column("household_id", sa.Integer(), nullable=False),
        sa.Column("rev", sa.Integer(), nullable=False),
        sa.Column("purged_rev", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["household_id"], ["households.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("household_id"),
    )
    if has_data:
        op.execute(
            "INSERT INTO sync_state_new (household_id, rev, purged_rev) "
            "SELECT 1, rev, purged_rev FROM sync_state WHERE id = 1"
        )
    op.drop_table("sync_state")
    op.rename_table("sync_state_new", "sync_state")


def downgrade() -> None:
    raise NotImplementedError("A server with households can't go back to one household; restore a backup instead.")
