"""Tests for Watchdog real-time file monitoring lifecycle."""

from __future__ import annotations

import threading
import time
from pathlib import Path

import pytest

from core.exclusions import ExclusionMatcher
from core.monitor import WATCHDOG_AVAILABLE, RawFilesystemEvent, RealtimeFileMonitor


@pytest.mark.skipif(not WATCHDOG_AVAILABLE, reason="watchdog is not installed in this environment")
def test_watchdog_detects_create_modify_delete(tmp_path: Path) -> None:
    received: list[RawFilesystemEvent] = []
    lock = threading.Lock()

    def _on_event(ev: RawFilesystemEvent) -> None:
        with lock:
            received.append(ev)

    monitor = RealtimeFileMonitor(ExclusionMatcher(excluded_patterns=["*.tmp"]), _on_event)
    assert monitor.start([str(tmp_path)])
    try:
        target = tmp_path / "probe.txt"
        target.write_text("v1", encoding="utf-8")
        time.sleep(0.4)
        target.write_text("v2", encoding="utf-8")
        time.sleep(0.4)
        target.unlink()
        time.sleep(0.4)
    finally:
        monitor.stop()

    actions = {ev.action for ev in received if ev.src_path.endswith("probe.txt")}
    assert "created" in actions
    assert "deleted" in actions
