"""repeat: item types that come back on a schedule (#51)

Revision ID: 0026
Revises: 0025
"""

import sqlalchemy as sa
from alembic import op

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("item_types") as b:
        b.add_column(sa.Column("repeat_every", sa.Integer(), server_default="0", nullable=False))
        b.add_column(sa.Column("repeat_unit", sa.String(length=5), server_default="week", nullable=False))
        b.add_column(sa.Column("repeat_next", sa.Date(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("item_types") as b:
        b.drop_column("repeat_next")
        b.drop_column("repeat_unit")
        b.drop_column("repeat_every")
