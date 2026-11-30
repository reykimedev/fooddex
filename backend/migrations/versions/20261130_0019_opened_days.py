"""opened-on countdown: days an opened package keeps, per item type and per product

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
    with op.batch_alter_table("item_types") as b:
        b.add_column(sa.Column("opened_days", sa.Integer(), nullable=True))
    with op.batch_alter_table("products") as b:
        b.add_column(sa.Column("opened_days", sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("products") as b:
        b.drop_column("opened_days")
    with op.batch_alter_table("item_types") as b:
        b.drop_column("opened_days")
