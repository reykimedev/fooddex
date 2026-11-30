from flask import Blueprint, current_app, g, request
from pydantic import BaseModel

from fooddex.db import Database

api = Blueprint("api", __name__, url_prefix="/api")


def db() -> Database:
    return current_app.extensions["fooddex_db"]


def body[T: BaseModel](model: type[T]) -> T:
    return model.model_validate(request.get_json(silent=True) or {})


def settings():
    return current_app.extensions["fooddex_settings"]


from fooddex import auth  # noqa: E402,F401
from fooddex.api import (  # noqa: E402  (routes register on import)
    cards,  # noqa: F401
    categories,  # noqa: F401
    history,  # noqa: F401
    inventory,  # noqa: F401
    lists,  # noqa: F401
    off_share,  # noqa: F401
    photos,  # noqa: F401
    prices,  # noqa: F401
    reminders,  # noqa: F401
    stores,  # noqa: F401
    sync,  # noqa: F401
    types,  # noqa: F401
    where,  # noqa: F401
)

__all__ = ["api", "body", "db", "g", "settings"]
