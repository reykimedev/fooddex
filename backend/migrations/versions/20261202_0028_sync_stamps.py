"""sync stamps: when each field of a synced row last changed, so the newest change wins (#240)

Revision ID: 0028
Revises: 0027
"""

import sqlalchemy as sa
from alembic import op

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None

TABLES = (
    "places",
    "item_types",
    "products",
    "stock_items",
    "shopping_lists",
    "store_chains",
    "stores",
    "aisles",
    "item_placements",
    "list_entries",
    "categories",
    "brands",
    "store_rules",
)


def upgrade() -> None:
    # Rows written before this have no stamps: the next change to them wins, as before.
    for table in TABLES:
        with op.batch_alter_table(table) as b:
            b.add_column(sa.Column("stamps", sa.JSON(), server_default="{}", nullable=False))


def downgrade() -> None:
    for table in TABLES:
        with op.batch_alter_table(table) as b:
            b.drop_column("stamps")
