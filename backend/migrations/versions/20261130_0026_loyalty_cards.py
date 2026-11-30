"""loyalty_cards: store cards shown as a barcode at the till (#55)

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
    op.create_table(
        "loyalty_cards",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("household_id", sa.Integer(), sa.ForeignKey("households.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("chain_id", sa.Integer(), sa.ForeignKey("store_chains.id", ondelete="SET NULL"), nullable=True),
        sa.Column("number", sa.String(length=80), nullable=False),
        sa.Column("format", sa.String(length=10), nullable=False),
        sa.Column("shared", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_loyalty_cards_household_id", "loyalty_cards", ["household_id"])
    op.create_index("ix_loyalty_cards_user_id", "loyalty_cards", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_loyalty_cards_user_id", table_name="loyalty_cards")
    op.drop_index("ix_loyalty_cards_household_id", table_name="loyalty_cards")
    op.drop_table("loyalty_cards")
