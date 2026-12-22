"""Tests for trusted baseline creation, immutability, and explicit authorization."""

from __future__ import annotations

from pathlib import Path

import pytest

from core.baseline import BaselineManager
from core.hasher import collect_stable_file_metadata
from core.integrity import STATUS_MATCH, STATUS_MODIFIED, compare_with_baseline


def test_baseline_never_silently_overwrites(tmp_path: Path) -> None:
    target = tmp_path / "policy.conf"
    target.write_text("allow=none\n", encoding="utf-8")
    meta_v1 = collect_stable_file_metadata(target, stable_delay_ms=10)

    bm = BaselineManager()
    created = bm.create_initial_baseline([meta_v1])
    assert len(created) == 1
    assert compare_with_baseline(bm.get(meta_v1.path), meta_v1, meta_v1.path).status == STATUS_MATCH

    target.write_text("allow=all\n", encoding="utf-8")
    meta_v2 = collect_stable_file_metadata(target, stable_delay_ms=10)

    # Re-running initial baseline must NOT replace existing trusted entry
    second = bm.create_initial_baseline([meta_v2])
    assert len(second) == 0
    assert compare_with_baseline(bm.get(meta_v2.path), meta_v2, meta_v2.path).status == STATUS_MODIFIED

    # Explicit authorization is required
    with pytest.raises(ValueError):
        bm.authorize_update(meta_v2, authorized_by="")

    rec = bm.authorize_update(meta_v2, authorized_by="isha", reason="Approved maintenance")
    assert rec.action == "AUTHORIZED_UPDATE"
    assert compare_with_baseline(bm.get(meta_v2.path), meta_v2, meta_v2.path).status == STATUS_MATCH
