"""list amounts: how many of an entry, in which unit; the unit each item type was last asked in

Revision ID: 0007
Revises: 0006
"""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("list_entries") as batch_op:
        batch_op.add_column(sa.Column("amount", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("unit", sa.String(length=12), nullable=True))
    with op.batch_alter_table("item_types") as batch_op:
        batch_op.add_column(sa.Column("unit", sa.String(length=12), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("item_types") as batch_op:
        batch_op.drop_column("unit")
    with op.batch_alter_table("list_entries") as batch_op:
        batch_op.drop_column("unit")
        batch_op.drop_column("amount")
