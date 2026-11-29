"""item types: generic items that products group under, Open Food Facts details on products

Revision ID: 0006
Revises: 0005
"""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "item_types",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("key", sa.String(length=60), nullable=True),
        sa.Column("name_en", sa.String(length=80), nullable=False),
        sa.Column("name_de", sa.String(length=80), nullable=False),
        sa.Column("category", sa.String(length=60), nullable=False),
        sa.Column("icon", sa.String(length=40), nullable=True),
        sa.Column("colour", sa.String(length=20), nullable=True),
        sa.Column("off_tags", sa.JSON(), nullable=False),
        sa.Column("min_stock", sa.Float(), nullable=False),
        sa.Column("auto_list", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("list_id", sa.Integer(), nullable=True),
        sa.Column("preferred_product_id", sa.Integer(), nullable=True),
        sa.Column("form", sa.String(length=10), nullable=True),
        sa.Column("hidden", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("uid", sa.String(length=36), nullable=False),
        sa.Column("rev", sa.Integer(), server_default="0", nullable=False),
        sa.ForeignKeyConstraint(["list_id"], ["shopping_lists.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["preferred_product_id"], ["products.id"], name="fk_item_types_preferred_product", ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("key"),
        sa.UniqueConstraint("uid"),
    )
    op.create_index(op.f("ix_item_types_rev"), "item_types", ["rev"], unique=False)

    with op.batch_alter_table("products", schema=None) as batch_op:
        batch_op.add_column(sa.Column("type_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("package_amount", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("package_unit", sa.String(length=16), nullable=True))
        for col in ("off_categories", "labels", "allergens", "traces"):
            batch_op.add_column(sa.Column(col, sa.JSON(), server_default="[]", nullable=False))
        for col in ("nutrition", "off_data"):
            batch_op.add_column(sa.Column(col, sa.JSON(), server_default="{}", nullable=False))
        batch_op.add_column(sa.Column("nutriscore", sa.String(length=1), nullable=True))
        batch_op.add_column(sa.Column("nova", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("storage", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("form", sa.String(length=10), nullable=True))
        batch_op.create_index(batch_op.f("ix_products_type_id"), ["type_id"], unique=False)
        batch_op.create_foreign_key("fk_products_type_id", "item_types", ["type_id"], ["id"], ondelete="SET NULL")
    # The defaults only filled existing rows; new rows get theirs from the model.
    with op.batch_alter_table("products", schema=None) as batch_op:
        for col in ("off_categories", "labels", "allergens", "traces", "nutrition", "off_data"):
            batch_op.alter_column(col, existing_type=sa.JSON(), server_default=None)

    with op.batch_alter_table("list_entries", schema=None) as batch_op:
        batch_op.add_column(sa.Column("type_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("form", sa.String(length=10), nullable=True))
        batch_op.add_column(sa.Column("labels", sa.JSON(), server_default="[]", nullable=False))
        batch_op.create_index(batch_op.f("ix_list_entries_type_id"), ["type_id"], unique=False)
        batch_op.create_foreign_key("fk_list_entries_type_id", "item_types", ["type_id"], ["id"], ondelete="SET NULL")
    with op.batch_alter_table("list_entries", schema=None) as batch_op:
        batch_op.alter_column("labels", existing_type=sa.JSON(), server_default=None)


def downgrade() -> None:
    with op.batch_alter_table("list_entries", schema=None) as batch_op:
        batch_op.drop_constraint("fk_list_entries_type_id", type_="foreignkey")
        batch_op.drop_index(batch_op.f("ix_list_entries_type_id"))
        batch_op.drop_column("labels")
        batch_op.drop_column("form")
        batch_op.drop_column("type_id")
    with op.batch_alter_table("products", schema=None) as batch_op:
        batch_op.drop_constraint("fk_products_type_id", type_="foreignkey")
        batch_op.drop_index(batch_op.f("ix_products_type_id"))
        for col in (
            "form",
            "storage",
            "nova",
            "nutriscore",
            "off_data",
            "nutrition",
            "traces",
            "allergens",
            "labels",
            "off_categories",
            "package_unit",
            "package_amount",
            "type_id",
        ):
            batch_op.drop_column(col)
    op.drop_index(op.f("ix_item_types_rev"), table_name="item_types")
    op.drop_table("item_types")
