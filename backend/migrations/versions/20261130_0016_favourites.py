"""favourites: a star on item types and products, one per household

Revision ID: 0016
Revises: 0015
"""

import sqlalchemy as sa
from alembic import op

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in ("item_types", "products"):
        with op.batch_alter_table(table) as b:
            b.add_column(sa.Column("favourite", sa.Boolean(), server_default=sa.false(), nullable=False))


def downgrade() -> None:
    for table in ("products", "item_types"):
        with op.batch_alter_table(table) as b:
            b.drop_column("favourite")
