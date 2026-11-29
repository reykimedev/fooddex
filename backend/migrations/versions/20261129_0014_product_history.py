"""product history: products the household has had, ratings and taste notes per member, never-buy

Revision ID: 0014
Revises: 0013
"""

import sqlalchemy as sa
from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "product_history",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_added_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("times_added", sa.Integer(), server_default="0", nullable=False),
        sa.Column("last_bought_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("never_buy", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("never_buy_by", sa.Integer(), nullable=True),
        sa.Column("never_buy_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["never_buy_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("product_id"),
    )
    op.create_table(
        "product_ratings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("history_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("stars", sa.Integer(), nullable=True),
        sa.Column("note", sa.String(length=200), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["history_id"], ["product_history.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("history_id", "user_id"),
    )
    op.create_index(op.f("ix_product_ratings_history_id"), "product_ratings", ["history_id"], unique=False)
    # Backfill: every product already scanned (it has a barcode), in stock (also used up, at 0) or bought.
    # The history starts when the product was made; stock rows say when it was last put away, purchases
    # when it was last ticked off a list in a store.
    op.execute(
        "INSERT INTO product_history (product_id, first_seen_at, last_added_at, times_added, last_bought_at, never_buy)"
        " SELECT p.id,"
        " p.created_at,"
        " (SELECT MAX(s.added_at) FROM stock_items s WHERE s.product_id = p.id),"
        " (SELECT COUNT(*) FROM stock_items s WHERE s.product_id = p.id),"
        " (SELECT MAX(b.bought_at) FROM purchases b WHERE b.product_id = p.id),"
        " false"
        " FROM products p"
        " WHERE p.barcode IS NOT NULL"
        " OR EXISTS (SELECT 1 FROM stock_items s WHERE s.product_id = p.id)"
        " OR EXISTS (SELECT 1 FROM purchases b WHERE b.product_id = p.id)"
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_product_ratings_history_id"), table_name="product_ratings")
    op.drop_table("product_ratings")
    op.drop_table("product_history")
