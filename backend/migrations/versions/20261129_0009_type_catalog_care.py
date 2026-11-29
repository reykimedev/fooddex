"""item types: customised flag for catalog updates, times listed for exporting the household's own items

Revision ID: 0009
Revises: 0008
"""

import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("item_types") as batch_op:
        batch_op.add_column(sa.Column("customised", sa.Boolean(), server_default=sa.false(), nullable=False))
        batch_op.add_column(sa.Column("times_listed", sa.Integer(), server_default="0", nullable=False))


def downgrade() -> None:
    with op.batch_alter_table("item_types") as batch_op:
        batch_op.drop_column("times_listed")
        batch_op.drop_column("customised")
