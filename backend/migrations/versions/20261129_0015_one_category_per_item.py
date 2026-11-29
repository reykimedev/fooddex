"""one category per item: products in an item take the item's category

An item whose products all sit in one other category moves there (the household moved them); otherwise
its products take the item's category. Open list entries of the item follow too.

Revision ID: 0015
Revises: 0014
"""

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    # Changed rows get a new rev, so phones pull them.
    rev = (bind.execute(sa.text("SELECT rev FROM sync_state WHERE id = 1")).scalar() or 0) + 1
    changed = False
    types = bind.execute(sa.text("SELECT id, category FROM item_types")).all()
    for type_id, category in types:
        cats = {c for (c,) in bind.execute(sa.text("SELECT category FROM products WHERE type_id = :t"), {"t": type_id})}
        if not cats:
            continue
        target = cats.pop() if len(cats) == 1 else category
        args = {"c": target, "t": type_id, "r": rev, "f": False}
        for stmt in (
            "UPDATE item_types SET category = :c, rev = :r WHERE id = :t AND category != :c",
            "UPDATE products SET category = :c, rev = :r WHERE type_id = :t AND category != :c",
            "UPDATE list_entries SET category = :c, rev = :r WHERE type_id = :t AND done = :f AND category != :c",
        ):
            changed |= bind.execute(sa.text(stmt), args).rowcount > 0
    if not changed:
        return
    if bind.execute(sa.text("UPDATE sync_state SET rev = :r WHERE id = 1"), {"r": rev}).rowcount == 0:
        bind.execute(sa.text("INSERT INTO sync_state (id, rev, purged_rev) VALUES (1, :r, 0)"), {"r": rev})


def downgrade() -> None:
    pass  # data only: the categories stay as they are
