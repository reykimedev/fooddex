"""built-in Swiss chains: builtin_key and kind on chains, and which built-ins were added once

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
    # Servers updated between #44 and the categories migration ran this as "0010": nothing left to do there.
    if "builtin_key" in {c["name"] for c in sa.inspect(op.get_bind()).get_columns("store_chains")}:
        return
    with op.batch_alter_table("store_chains") as batch_op:
        batch_op.add_column(sa.Column("builtin_key", sa.String(length=40), nullable=True))
        batch_op.add_column(sa.Column("kind", sa.String(length=20), server_default="supermarket", nullable=False))
        batch_op.create_unique_constraint("uq_store_chains_builtin_key", ["builtin_key"])
    op.create_table(
        "builtin_chains_seen",
        sa.Column("key", sa.String(length=40), nullable=False),
        sa.Column("added_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("key"),
    )


def downgrade() -> None:
    op.drop_table("builtin_chains_seen")
    with op.batch_alter_table("store_chains") as batch_op:
        batch_op.drop_constraint("uq_store_chains_builtin_key", type_="unique")
        batch_op.drop_column("kind")
        batch_op.drop_column("builtin_key")
