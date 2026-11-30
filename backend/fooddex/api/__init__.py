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
from fooddex.api import categories, history, inventory, lists, off_share, photos, prices, reminders, stores, sync, types, where  # noqa: E402,F401  (routes register on import)

__all__ = ["api", "body", "db", "g", "settings"]
