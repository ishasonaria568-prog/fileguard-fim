"""Tests for alert rule evaluation and duplicate notification suppression."""

from __future__ import annotations

from pathlib import Path

from core.alert_engine import AlertEngine
from core.alert_rules import load_rules
from core.event_processor import EventProcessor


def test_alert_severity_and_deduplication(tmp_path: Path) -> None:
    rules = load_rules(
        [
            {
                "id": "crit",
                "name": "Critical Change",
                "severity": "CRITICAL",
                "event_types": ["MODIFIED"],
                "path_patterns": ["*.env"],
            },
            {
                "id": "low",
                "name": "New File",
                "severity": "LOW",
                "event_types": ["CREATED"],
                "path_patterns": ["*"],
            },
        ]
    )
    engine = AlertEngine(rules=rules, dedup_window_seconds=60)
    processor = EventProcessor()

    ev1 = processor.build_event("MODIFIED", str(tmp_path / "app.env"), source="WATCHDOG")
    ev2 = processor.build_event("MODIFIED", str(tmp_path / "app.env"), source="WATCHDOG")
    ev3 = processor.build_event("CREATED", str(tmp_path / "notes.txt"), source="WATCHDOG")

    a1 = engine.evaluate(ev1)
    a2 = engine.evaluate(ev2)
    a3 = engine.evaluate(ev3)

    assert a1 is not None and a1.severity == "CRITICAL" and a1.notification_suppressed is False
    assert a2 is not None and a2.severity == "CRITICAL" and a2.notification_suppressed is True
    assert a3 is not None and a3.severity == "LOW"
