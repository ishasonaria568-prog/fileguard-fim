"""Tests for event deduplication and rename correlation."""

from __future__ import annotations

import time
from pathlib import Path

from core.event_processor import EVENT_DELETED, EVENT_RENAMED, EventProcessor


def test_event_deduplication(tmp_path: Path) -> None:
    processor = EventProcessor(debounce_ms=500, rename_window_ms=500)
    fpath = str(tmp_path / "a.txt")
    assert processor.is_duplicate("MODIFIED", fpath, "abc") is False
    assert processor.is_duplicate("MODIFIED", fpath, "abc") is True
    assert processor.is_duplicate("MODIFIED", fpath, "def") is False


def test_rename_correlation_and_delete_flush(tmp_path: Path) -> None:
    processor = EventProcessor(debounce_ms=100, rename_window_ms=300)
    old_p = str(tmp_path / "old.txt")
    new_p = str(tmp_path / "new.txt")
    processor.record_pending_delete(old_p, previous_hash="hash123", file_size=42, inode=None)

    ev = processor.try_correlate_rename(new_p, new_hash="hash123", new_size=42, new_inode=None)
    assert ev is not None
    assert ev.event_type == EVENT_RENAMED
    assert ev.previous_path == str(Path(old_p).resolve(strict=False))

    # Unmatched deletion becomes DELETED after window expires
    gone_p = str(tmp_path / "gone.txt")
    processor.record_pending_delete(gone_p, previous_hash="hash999", file_size=12, inode=None)
    time.sleep(0.35)
    flushed = processor.flush_expired_deletes()
    assert len(flushed) == 1
    assert flushed[0].event_type == EVENT_DELETED
