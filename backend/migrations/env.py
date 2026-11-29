from alembic import context
from sqlalchemy import create_engine

from fooddex import models  # noqa: F401  (registers tables)
from fooddex.config import Settings
from fooddex.db import Base

url = context.config.get_main_option("sqlalchemy.url") or Settings().database_url


def run() -> None:
    engine = create_engine(url)
    with engine.connect() as conn:
        context.configure(connection=conn, target_metadata=Base.metadata, render_as_batch=True)
        with context.begin_transaction():
            context.run_migrations()


run()
