"""starter tags and aliases on items: Spaghetti under Pasta, Long grain rice found as "Carolina"

Revision ID: 0019
Revises: 0018
"""

import sqlalchemy as sa
from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("item_types") as t:
        t.add_column(sa.Column("catalog_tags", sa.JSON(), nullable=False, server_default="[]"))
        t.add_column(sa.Column("aliases", sa.JSON(), nullable=False, server_default="[]"))


def downgrade() -> None:
    with op.batch_alter_table("item_types") as t:
        t.drop_column("aliases")
        t.drop_column("catalog_tags")
