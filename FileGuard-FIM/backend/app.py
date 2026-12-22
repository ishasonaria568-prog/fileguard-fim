"""Flask application factory for FileGuard FIM."""

from __future__ import annotations

from pathlib import Path

from flask import Flask

from backend.api import create_api_blueprint
from backend.routes import create_web_blueprint
from backend.security import apply_security_headers
from services.startup import AppContext


def create_app(context: AppContext) -> Flask:
    frontend_dir = Path(context.base_dir) / "frontend"
    app = Flask(
        __name__,
        template_folder=str(frontend_dir / "templates"),
        static_folder=str(frontend_dir / "static"),
        static_url_path="/static",
    )
    app.config["JSON_SORT_KEYS"] = False
    app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024
    app.config["FILEGUARD_CONTEXT"] = context

    app.after_request(apply_security_headers)
    app.register_blueprint(create_web_blueprint())
    app.register_blueprint(create_api_blueprint(context), url_prefix="/api")

    return app
