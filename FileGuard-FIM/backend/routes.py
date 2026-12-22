"""HTML page routes for the FileGuard FIM dashboard."""

from __future__ import annotations

from flask import Blueprint, render_template


def create_web_blueprint() -> Blueprint:
    bp = Blueprint("web", __name__)

    @bp.get("/")
    def dashboard() -> str:
        return render_template("dashboard.html", active_page="dashboard")

    @bp.get("/inventory")
    def inventory() -> str:
        return render_template("inventory.html", active_page="inventory")

    @bp.get("/events")
    def events() -> str:
        return render_template("events.html", active_page="events")

    @bp.get("/alerts")
    def alerts() -> str:
        return render_template("alerts.html", active_page="alerts")

    @bp.get("/settings")
    def settings() -> str:
        return render_template("settings.html", active_page="settings")

    return bp
