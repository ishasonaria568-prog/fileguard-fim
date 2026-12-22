"""Tests for independent reconciliation recovering missed creates, edits, renames, and deletes."""

from __future__ import annotations

from pathlib import Path

from core.event_processor import EventProcessor
from core.exclusions import ExclusionMatcher
from core.reconciler import ReconciliationEngine
from core.scanner import DirectoryScanner


def test_reconciliation_detects_all_missed_changes(tmp_path: Path) -> None:
    f_keep = tmp_path / "keep.txt"
    f_mod = tmp_path / "modify.txt"
    f_del = tmp_path / "delete.txt"
    f_ren_old = tmp_path / "old_name.txt"
    f_keep.write_text("unchanged", encoding="utf-8")
    f_mod.write_text("before", encoding="utf-8")
    f_del.write_text("will be removed", encoding="utf-8")
    f_ren_old.write_text("unique rename payload 123456", encoding="utf-8")

    scanner = DirectoryScanner(exclusions=ExclusionMatcher(), stable_delay_ms=10)
    reconciler = ReconciliationEngine(scanner, EventProcessor())

    initial = scanner.scan_targets([tmp_path])
    inventory = {
        p: {
            "path": m.path,
            "name": m.name,
            "size": m.size,
            "sha256": m.sha256,
            "permissions": m.permissions,
        }
        for p, m in initial.files.items()
    }

    # Simulate changes while monitor was offline
    f_mod.write_text("after modification", encoding="utf-8")
    f_del.unlink()
    f_ren_old.rename(tmp_path / "new_name.txt")
    (tmp_path / "added.txt").write_text("brand new file", encoding="utf-8")

    outcome = reconciler.reconcile([str(tmp_path)], inventory, source="RECOVERY_SCAN")
    assert outcome is not None
    detected_types = {ev.event_type for ev in outcome.events}
    assert detected_types == {"CREATED", "MODIFIED", "DELETED", "RENAMED"}
