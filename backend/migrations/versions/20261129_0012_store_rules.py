"""where items are sold: brands, store rules, purchases, product brand, branch address, chain website

Revision ID: 0012
Revises: 0011
"""

import sqlalchemy as sa
from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "brands",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("off_tag", sa.String(length=120), nullable=True),
        sa.Column("builtin_key", sa.String(length=40), nullable=True),
        sa.Column("uid", sa.String(length=36), nullable=False),
        sa.Column("rev", sa.Integer(), server_default="0", nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("builtin_key"),
        sa.UniqueConstraint("name"),
        sa.UniqueConstraint("uid"),
    )
    with op.batch_alter_table("brands", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_brands_off_tag"), ["off_tag"], unique=False)
        batch_op.create_index(batch_op.f("ix_brands_rev"), ["rev"], unique=False)

    op.create_table(
        "purchases",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=True),
        sa.Column("type_id", sa.Integer(), nullable=True),
        sa.Column("item", sa.String(length=160), nullable=False),
        sa.Column("bought_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["store_id"], ["stores.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["type_id"], ["item_types.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("purchases", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_purchases_product_id"), ["product_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_purchases_store_id"), ["store_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_purchases_type_id"), ["type_id"], unique=False)

    op.create_table(
        "store_rules",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("chain_id", sa.Integer(), nullable=True),
        sa.Column("store_id", sa.Integer(), nullable=True),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("brand_id", sa.Integer(), nullable=True),
        sa.Column("product_id", sa.Integer(), nullable=True),
        sa.Column("type_id", sa.Integer(), nullable=True),
        sa.Column("item", sa.String(length=160), nullable=True),
        sa.Column("off_tag", sa.String(length=120), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("uid", sa.String(length=36), nullable=False),
        sa.Column("rev", sa.Integer(), server_default="0", nullable=False),
        sa.ForeignKeyConstraint(["brand_id"], ["brands.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["chain_id"], ["store_chains.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["store_id"], ["stores.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["type_id"], ["item_types.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("uid"),
    )
    with op.batch_alter_table("store_rules", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_store_rules_brand_id"), ["brand_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_store_rules_chain_id"), ["chain_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_store_rules_product_id"), ["product_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_store_rules_rev"), ["rev"], unique=False)
        batch_op.create_index(batch_op.f("ix_store_rules_store_id"), ["store_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_store_rules_type_id"), ["type_id"], unique=False)

    with op.batch_alter_table("products", schema=None) as batch_op:
        batch_op.add_column(sa.Column("brand_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("sold_anywhere", sa.Boolean(), server_default=sa.false(), nullable=False))
        batch_op.create_index(batch_op.f("ix_products_brand_id"), ["brand_id"], unique=False)
        batch_op.create_foreign_key("fk_products_brand_id", "brands", ["brand_id"], ["id"], ondelete="SET NULL")

    with op.batch_alter_table("store_chains", schema=None) as batch_op:
        batch_op.add_column(sa.Column("website", sa.String(length=200), nullable=True))

    with op.batch_alter_table("stores", schema=None) as batch_op:
        batch_op.add_column(sa.Column("address", sa.String(length=200), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("stores", schema=None) as batch_op:
        batch_op.drop_column("address")

    with op.batch_alter_table("store_chains", schema=None) as batch_op:
        batch_op.drop_column("website")

    with op.batch_alter_table("products", schema=None) as batch_op:
        batch_op.drop_constraint("fk_products_brand_id", type_="foreignkey")
        batch_op.drop_index(batch_op.f("ix_products_brand_id"))
        batch_op.drop_column("sold_anywhere")
        batch_op.drop_column("brand_id")

    with op.batch_alter_table("store_rules", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_store_rules_type_id"))
        batch_op.drop_index(batch_op.f("ix_store_rules_store_id"))
        batch_op.drop_index(batch_op.f("ix_store_rules_rev"))
        batch_op.drop_index(batch_op.f("ix_store_rules_product_id"))
        batch_op.drop_index(batch_op.f("ix_store_rules_chain_id"))
        batch_op.drop_index(batch_op.f("ix_store_rules_brand_id"))

    op.drop_table("store_rules")
    with op.batch_alter_table("purchases", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_purchases_type_id"))
        batch_op.drop_index(batch_op.f("ix_purchases_store_id"))
        batch_op.drop_index(batch_op.f("ix_purchases_product_id"))

    op.drop_table("purchases")
    with op.batch_alter_table("brands", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_brands_rev"))
        batch_op.drop_index(batch_op.f("ix_brands_off_tag"))

    op.drop_table("brands")
