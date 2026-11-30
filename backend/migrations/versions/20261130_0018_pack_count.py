"""pieces per pack on products (a 6-pack of 1.5 l bottles)

Revision ID: 0018
Revises: 0017
"""

import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("products") as b:
        b.add_column(sa.Column("pack_count", sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("products") as b:
        b.drop_column("pack_count")
