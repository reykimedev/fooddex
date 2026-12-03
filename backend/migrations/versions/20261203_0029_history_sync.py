"""history sync: buy history and ratings on the phones too (uid, rev, stamps), for offline use (#256)

Revision ID: 0029
Revises: 0028
"""

import uuid

import sqlalchemy as sa
from alembic import op

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None

TABLES = ("product_history", "product_ratings")


def upgrade() -> None:
    conn = op.get_bind()
    for table in TABLES:
        with op.batch_alter_table(table) as b:
            b.add_column(sa.Column("uid", sa.String(length=36), nullable=True))
            b.add_column(sa.Column("rev", sa.Integer(), server_default="0", nullable=False))
            b.add_column(sa.Column("stamps", sa.JSON(), server_default="{}", nullable=False))
        # Rows from before get a uid now. An app that has no history table yet pulls everything once (engine.load).
        t = sa.table(table, sa.column("id", sa.Integer), sa.column("uid", sa.String))
        for (row_id,) in conn.execute(sa.select(t.c.id)).all():
            conn.execute(sa.update(t).where(t.c.id == row_id).values(uid=str(uuid.uuid4())))
        with op.batch_alter_table(table) as b:
            b.alter_column("uid", existing_type=sa.String(length=36), nullable=False)
            b.create_unique_constraint(f"uq_{table}_uid", ["uid"])
            b.create_index(b.f(f"ix_{table}_rev"), ["rev"], unique=False)


def downgrade() -> None:
    for table in TABLES:
        with op.batch_alter_table(table) as b:
            b.drop_index(b.f(f"ix_{table}_rev"))
            b.drop_constraint(f"uq_{table}_uid", type_="unique")
            b.drop_column("stamps")
            b.drop_column("rev")
            b.drop_column("uid")
