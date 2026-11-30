"""pieces per pack on products (a 6-pack of 1.5 l bottles)

Revision ID: 0017
Revises: 0016
"""

import sqlalchemy as sa
from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("products") as b:
        b.add_column(sa.Column("pack_count", sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("products") as b:
        b.drop_column("pack_count")
