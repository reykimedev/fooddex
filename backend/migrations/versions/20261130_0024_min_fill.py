"""min_fill: restock an item or product by the fill level of the open one (#92)

Revision ID: 0024
Revises: 0023
"""

import sqlalchemy as sa
from alembic import op

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in ("item_types", "products"):
        with op.batch_alter_table(table) as b:
            b.add_column(sa.Column("min_fill", sa.Integer(), server_default="0", nullable=False))


def downgrade() -> None:
    for table in ("products", "item_types"):
        with op.batch_alter_table(table) as b:
            b.drop_column("min_fill")
