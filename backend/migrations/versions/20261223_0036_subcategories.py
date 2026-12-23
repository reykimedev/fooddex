"""sub-categories, the order of items in an aisle, and newer built-in aisles offered to changed chains

The categories themselves are split at start-up, per household (fooddex.category_split).

Revision ID: 0036
Revises: 0035
"""

import sqlalchemy as sa
from alembic import op

revision = "0036"
down_revision = "0035"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("categories") as t:
        t.add_column(sa.Column("parent", sa.String(length=60), nullable=True))
    with op.batch_alter_table("item_types") as t:
        t.add_column(sa.Column("subcategory", sa.String(length=60), nullable=True))
    with op.batch_alter_table("aisles") as t:
        t.add_column(sa.Column("item_order", sa.JSON(), nullable=False, server_default="[]"))
    with op.batch_alter_table("store_chains") as t:
        t.add_column(sa.Column("new_layout", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table("store_chains") as t:
        t.drop_column("new_layout")
    with op.batch_alter_table("aisles") as t:
        t.drop_column("item_order")
    with op.batch_alter_table("item_types") as t:
        t.drop_column("subcategory")
    with op.batch_alter_table("categories") as t:
        t.drop_column("parent")
