"""stock size and fill: one package's size per batch, how full the open one is

Revision ID: 0011
Revises: 0010
"""

import sqlalchemy as sa
from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("stock_items") as batch_op:
        batch_op.add_column(sa.Column("package_amount", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("package_unit", sa.String(length=16), nullable=True))
        batch_op.add_column(sa.Column("fill_percent", sa.Integer(), nullable=True))
    # Batches already in stock take their product's size, so the next scan of it still tops them up.
    op.execute(
        "UPDATE stock_items SET"
        " package_amount = (SELECT package_amount FROM products WHERE products.id = stock_items.product_id),"
        " package_unit = (SELECT package_unit FROM products WHERE products.id = stock_items.product_id)"
    )


def downgrade() -> None:
    with op.batch_alter_table("stock_items") as batch_op:
        batch_op.drop_column("fill_percent")
        batch_op.drop_column("package_unit")
        batch_op.drop_column("package_amount")
