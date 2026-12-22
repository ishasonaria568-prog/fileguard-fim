"""Tests for DirectoryScanner exclusion filtering and incomplete scan reporting."""

from __future__ import annotations

from pathlib import Path

from core.exclusions import ExclusionMatcher
from core.scanner import DirectoryScanner


def test_scanner_respects_exclusions_and_collects_files(tmp_path: Path) -> None:
    (tmp_path / "app.py").write_text("print('ok')\n", encoding="utf-8")
    (tmp_path / "scratch.tmp").write_text("ignore\n", encoding="utf-8")
    cache_dir = tmp_path / "__pycache__"
    cache_dir.mkdir()
    (cache_dir / "mod.pyc").write_bytes(b"\x00\x01")

    exclusions = ExclusionMatcher(
        excluded_patterns=["*.tmp", "*.pyc"],
        excluded_directories=["__pycache__"],
    )
    scanner = DirectoryScanner(exclusions=exclusions, stable_delay_ms=10)
    result = scanner.scan_targets([tmp_path])

    names = {m.name for m in result.files.values()}
    assert result.complete is True
    assert result.status == "COMPLETED"
    assert "app.py" in names
    assert "scratch.tmp" not in names
    assert "mod.pyc" not in names


def test_scanner_flags_missing_path_incomplete(tmp_path: Path) -> None:
    scanner = DirectoryScanner(exclusions=ExclusionMatcher(), stable_delay_ms=10)
    result = scanner.scan_targets([tmp_path / "does_not_exist"])
    assert result.complete is False
    assert result.status == "INCOMPLETE"
    assert len(result.errors) == 1
