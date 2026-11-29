import logging
import os

from flask import Flask, jsonify, send_from_directory

from fooddex import errors
from fooddex.config import Settings
from fooddex.db import Base, Database


def create_app(settings: Settings | None = None, create_tables: bool = False) -> Flask:
    cfg = settings or Settings()
    app = Flask(__name__, static_folder=None)
    app.extensions["fooddex_settings"] = cfg
    app.extensions["fooddex_db"] = database = Database(cfg.database_url)
    if create_tables:
        Base.metadata.create_all(database.engine)
    logging.basicConfig(level=logging.INFO, format='{"level":"%(levelname)s","logger":"%(name)s","msg":"%(message)s"}')

    from fooddex.api import api

    app.register_blueprint(api)
    errors.register(app)

    @app.get("/healthz")
    def healthz():
        return jsonify(status="ok")

    if cfg.static_dir and os.path.isdir(cfg.static_dir):
        # The built web app; every unknown path is a client-side route.
        @app.get("/", defaults={"path": ""})
        @app.get("/<path:path>")
        def web(path: str):
            full = os.path.join(cfg.static_dir, path)
            if path and os.path.isfile(full):
                return send_from_directory(cfg.static_dir, path)
            return send_from_directory(cfg.static_dir, "index.html")

    return app
