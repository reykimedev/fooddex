import json
import logging
import os

from flask import Flask, jsonify, send_from_directory
from werkzeug.middleware.proxy_fix import ProxyFix

from fooddex import errors
from fooddex.config import Settings
from fooddex.db import Base, Database


def create_app(settings: Settings | None = None, create_tables: bool = False) -> Flask:
    cfg = settings or Settings()
    app = Flask(__name__, static_folder=None)
    if cfg.proxy_hops:
        hops = cfg.proxy_hops
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=hops, x_proto=hops, x_host=hops)  # type: ignore[method-assign]
    app.extensions["fooddex_settings"] = cfg
    app.extensions["fooddex_db"] = database = Database(cfg.database_url)
    if create_tables:
        from fooddex import households

        Base.metadata.create_all(database.engine)
        # A fresh database starts with one household; the first owner to set up takes it.
        if not database.household_ids():
            with database.session(None) as s:
                households.create(s, cfg)
        households.update_all(database, cfg)
    _json_logs()

    from fooddex import auth
    from fooddex.api import api

    app.register_blueprint(api)
    auth.register(app)
    errors.register(app)

    if cfg.jobs_enabled:
        from zoneinfo import ZoneInfo

        from fooddex import jobs

        app.extensions["fooddex_jobs"] = jobs.start_worker(database, ZoneInfo(cfg.timezone))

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


_EXTRA = ("audit", "user", "method", "path", "status", "barcode", "error")


class JsonFormatter(logging.Formatter):
    """One JSON object per line; audit lines carry "audit": true (handbook observability block)."""

    def format(self, record: logging.LogRecord) -> str:
        out = {"level": record.levelname, "logger": record.name, "msg": record.getMessage()}
        out |= {k: getattr(record, k) for k in _EXTRA if hasattr(record, k)}
        return json.dumps(out)


def _json_logs() -> None:
    root = logging.getLogger()
    if any(isinstance(h.formatter, JsonFormatter) for h in root.handlers):
        return
    h = logging.StreamHandler()
    h.setFormatter(JsonFormatter())
    root.addHandler(h)
    root.setLevel(logging.INFO)
