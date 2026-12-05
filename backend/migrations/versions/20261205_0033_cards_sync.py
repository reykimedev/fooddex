"""cards sync: store cards on the phones too (uid, rev, stamps), added and edited offline (#261)

Revision ID: 0033
Revises: 0032
"""

import uuid

import sqlalchemy as sa
from alembic import op

revision = "0033"
down_revision = "0032"
branch_labels = None
depends_on = None

# Table and its primary key column.
TABLES = {"loyalty_cards": "id"}


def upgrade() -> None:
    conn = op.get_bind()
    for name, pk in TABLES.items():
        with op.batch_alter_table(name) as b:
            b.add_column(sa.Column("uid", sa.String(length=36), nullable=True))
            b.add_column(sa.Column("rev", sa.Integer(), server_default="0", nullable=False))
            b.add_column(sa.Column("stamps", sa.JSON(), server_default="{}", nullable=False))
        # Rows from before get a uid now. An app without these tables pulls everything once (engine.load).
        t = sa.table(name, sa.column(pk, sa.Integer), sa.column("uid", sa.String))
        for (key,) in conn.execute(sa.select(t.c[pk])).all():
            conn.execute(sa.update(t).where(t.c[pk] == key).values(uid=str(uuid.uuid4())))
        with op.batch_alter_table(name) as b:
            b.alter_column("uid", existing_type=sa.String(length=36), nullable=False)
            b.create_unique_constraint(f"uq_{name}_uid", ["uid"])
            b.create_index(b.f(f"ix_{name}_rev"), ["rev"], unique=False)


def downgrade() -> None:
    for name in TABLES:
        with op.batch_alter_table(name) as b:
            b.drop_index(b.f(f"ix_{name}_rev"))
            b.drop_constraint(f"uq_{name}_uid", type_="unique")
            b.drop_column("stamps")
            b.drop_column("rev")
            b.drop_column("uid")
