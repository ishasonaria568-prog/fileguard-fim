"""Tests for Flask REST API endpoints and validation."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

pytest.importorskip("flask")
pytest.importorskip("sqlalchemy")

from backend.app import create_app
from services.startup import bootstrap_application


def test_api_dashboard_paths_and_scan(tmp_path: Path) -> None:
    cfg = json.loads((Path(__file__).resolve().parent.parent / "config.json").read_text(encoding="utf-8"))
    cfg["database"]["path"] = str(tmp_path / "test.db")
    cfg["database"]["backup_dir"] = str(tmp_path / "backups")
    cfg["logging"]["file"] = str(tmp_path / "test.log")
    cfg["monitoring"]["enable_realtime_watchdog"] = False
    cfg["monitoring"]["enable_periodic_reconciliation"] = False
    cfg_path = tmp_path / "config.json"
    cfg_path.write_text(json.dumps(cfg), encoding="utf-8")

    watch_dir = tmp_path / "watched"
    watch_dir.mkdir()
    (watch_dir / "settings.ini").write_text("k=v\n", encoding="utf-8")

    ctx = bootstrap_application(base_dir=Path(__file__).resolve().parent.parent, config_path=cfg_path, auto_start_monitor=False)
    try:
        app = create_app(ctx)
        client = app.test_client()

        assert client.get("/api/health").status_code == 200
        resp = client.post("/api/paths", json={"path": str(watch_dir), "label": "Test Dir"})
        assert resp.status_code == 201

        dash = client.get("/api/dashboard").get_json()
        assert dash["summary"]["total_files"] == 1

        (watch_dir / "settings.ini").write_text("k=changed\n", encoding="utf-8")
        scan_res = client.post("/api/scan").get_json()
        assert scan_res["events_detected"] == 1

        alerts = client.get("/api/alerts").get_json()["items"]
        assert len(alerts) >= 1
        alert_id = alerts[0]["alert_id"]
        assert client.post(f"/api/alerts/{alert_id}/acknowledge", json={}).status_code == 200
        assert client.post(f"/api/alerts/{alert_id}/resolve", json={}).status_code == 200
    finally:
        ctx.shutdown()
