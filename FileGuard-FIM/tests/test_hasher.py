"""Tests for chunk-based stable SHA-256 hashing."""

from __future__ import annotations

import hashlib
from pathlib import Path

import pytest

from core.hasher import collect_stable_file_metadata, compute_sha256


def test_compute_sha256_matches_hashlib(tmp_path: Path) -> None:
    sample = tmp_path / "sample.txt"
    payload = b"FileGuard FIM integrity test payload\n" * 100
    sample.write_bytes(payload)

    expected = hashlib.sha256(payload).hexdigest()
    assert compute_sha256(sample, chunk_size=64) == expected


def test_collect_stable_metadata(tmp_path: Path) -> None:
    target = tmp_path / "config.conf"
    target.write_text("mode=strict\n", encoding="utf-8")

    meta = collect_stable_file_metadata(target, stable_delay_ms=20, retries=2)
    assert meta.name == "config.conf"
    assert meta.extension == ".conf"
    assert meta.size == len("mode=strict\n")
    assert len(meta.sha256) == 64


def test_symlink_rejected_when_disallowed(tmp_path: Path) -> None:
    real_file = tmp_path / "real.txt"
    real_file.write_text("secret", encoding="utf-8")
    link = tmp_path / "link.txt"
    try:
        link.symlink_to(real_file)
    except OSError:
        pytest.skip("Symlink creation requires elevated privileges on this OS.")

    with pytest.raises(PermissionError):
        collect_stable_file_metadata(link, follow_symlinks=False)
