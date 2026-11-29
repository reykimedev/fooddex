"""offline sync: uid and rev on synced rows, change counter, tombstones, action log

Revision ID: 0004
Revises: 0003
"""

import uuid

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None

SYNCED = (
    "places",
    "products",
    "stock_items",
    "shopping_lists",
    "store_chains",
    "stores",
    "aisles",
    "item_placements",
    "list_entries",
)


def upgrade() -> None:
    conn = op.get_bind()
    for table in SYNCED:
        with op.batch_alter_table(table, schema=None) as batch_op:
            batch_op.add_column(sa.Column("uid", sa.String(length=36), nullable=True))
            batch_op.add_column(sa.Column("rev", sa.Integer(), server_default="0", nullable=False))
        # Rows from before sync get a uid now; rev 0 means "older than any phone's first sync".
        t = sa.table(table, sa.column("id", sa.Integer), sa.column("uid", sa.String))
        for (row_id,) in conn.execute(sa.select(t.c.id)).all():
            conn.execute(sa.update(t).where(t.c.id == row_id).values(uid=str(uuid.uuid4())))
        with op.batch_alter_table(table, schema=None) as batch_op:
            batch_op.alter_column("uid", existing_type=sa.String(length=36), nullable=False)
            batch_op.create_unique_constraint(f"uq_{table}_uid", ["uid"])
            batch_op.create_index(batch_op.f(f"ix_{table}_rev"), ["rev"], unique=False)

    op.create_table(
        "sync_state",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("rev", sa.Integer(), nullable=False),
        sa.Column("purged_rev", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.execute("INSERT INTO sync_state (id, rev, purged_rev) VALUES (1, 0, 0)")
    op.create_table(
        "sync_tombstones",
        sa.Column("uid", sa.String(length=36), nullable=False),
        sa.Column("kind", sa.String(length=40), nullable=False),
        sa.Column("rev", sa.Integer(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("uid"),
    )
    with op.batch_alter_table("sync_tombstones", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_sync_tombstones_rev"), ["rev"], unique=False)
    op.create_table(
        "sync_aliases",
        sa.Column("uid", sa.String(length=36), nullable=False),
        sa.Column("target_uid", sa.String(length=36), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("uid"),
    )
    op.create_table(
        "sync_actions",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=True),
        sa.Column("type", sa.String(length=40), nullable=False),
        sa.Column("result", sa.JSON(), nullable=False),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("sync_actions", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_sync_actions_applied_at"), ["applied_at"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("sync_actions", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_sync_actions_applied_at"))
    op.drop_table("sync_actions")
    op.drop_table("sync_aliases")
    with op.batch_alter_table("sync_tombstones", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_sync_tombstones_rev"))
    op.drop_table("sync_tombstones")
    op.drop_table("sync_state")
    for table in reversed(SYNCED):
        with op.batch_alter_table(table, schema=None) as batch_op:
            batch_op.drop_index(batch_op.f(f"ix_{table}_rev"))
            batch_op.drop_constraint(f"uq_{table}_uid", type_="unique")
            batch_op.drop_column("rev")
            batch_op.drop_column("uid")
