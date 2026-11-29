"""categories: editable rows with names, icon, colour and order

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
    # Rows are added at start-up by fooddex.categories.sync_categories (starter ones and every name in use).
    op.create_table(
        "categories",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("key", sa.String(length=60), nullable=False),
        sa.Column("name_en", sa.String(length=60), nullable=False),
        sa.Column("name_de", sa.String(length=60), nullable=False),
        sa.Column("icon", sa.String(length=40), nullable=True),
        sa.Column("colour", sa.String(length=20), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("starter", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("hidden", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("customised", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("uid", sa.String(length=36), nullable=False),
        sa.Column("rev", sa.Integer(), server_default="0", nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("key"),
        sa.UniqueConstraint("uid"),
    )
    op.create_index(op.f("ix_categories_rev"), "categories", ["rev"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_categories_rev"), table_name="categories")
    op.drop_table("categories")
