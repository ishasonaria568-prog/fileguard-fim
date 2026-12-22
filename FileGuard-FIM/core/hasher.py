"""Chunk-based stable SHA-256 file hashing utilities."""

from __future__ import annotations

import hashlib
import logging
import os
import stat
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

logger = logging.getLogger("fileguard.hasher")

DEFAULT_CHUNK_SIZE = 65536
SUPPORTED_ALGORITHMS = {"sha256"}


@dataclass(frozen=True)
class FileMetadata:
    name: str
    path: str
    extension: str
    size: int
    sha256: str
    created_at: Optional[str]
    modified_at: str
    permissions: Optional[str]
    inode: Optional[int]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _ts_to_iso(timestamp: float) -> str:
    return datetime.fromtimestamp(timestamp, tz=timezone.utc).isoformat()


def _format_permissions(mode: int) -> str:
    try:
        return oct(stat.S_IMODE(mode))
    except Exception:
        return ""


def compute_sha256(
    file_path: str | Path,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    algorithm: str = "sha256",
    max_file_size_bytes: Optional[int] = None,
) -> str:
    """Compute SHA-256 hex digest using streaming chunk reads."""
    algo = algorithm.lower()
    if algo not in SUPPORTED_ALGORITHMS:
        raise ValueError(f"Unsupported hash algorithm: {algorithm}")

    path = Path(file_path)
    hasher = hashlib.new(algo)
    total_read = 0

    with path.open("rb") as handle:
        while True:
            chunk = handle.read(chunk_size)
            if not chunk:
                break
            total_read += len(chunk)
            if max_file_size_bytes is not None and total_read > max_file_size_bytes:
                raise ValueError(
                    f"File exceeds configured max_file_size_bytes ({max_file_size_bytes}): {path}"
                )
            hasher.update(chunk)

    return hasher.hexdigest()


def collect_stable_file_metadata(
    file_path: str | Path,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    stable_delay_ms: int = 200,
    retries: int = 3,
    follow_symlinks: bool = False,
    max_file_size_bytes: Optional[int] = None,
) -> FileMetadata:
    """
    Collect file metadata and SHA-256 hash only after verifying file size,
    modification time, and digest are stable across the write window.
    Raises explicit exceptions on permission errors, missing files, symlinks
    (when disallowed), or continuously changing files.
    """
    path = Path(file_path)
    if not follow_symlinks and path.is_symlink():
        raise PermissionError(f"Symbolic links are excluded by policy: {path}")

    last_error: Optional[Exception] = None
    delay_seconds = max(0.0, stable_delay_ms / 1000.0)

    for attempt in range(1, max(1, retries) + 1):
        try:
            stat_before = path.lstat() if not follow_symlinks else path.stat()
            if not stat.S_ISREG(stat_before.st_mode):
                raise IsADirectoryError(f"Not a regular file: {path}")

            if max_file_size_bytes is not None and stat_before.st_size > max_file_size_bytes:
                raise ValueError(
                    f"File size {stat_before.st_size} exceeds limit {max_file_size_bytes}: {path}"
                )

            digest_first = compute_sha256(
                path,
                chunk_size=chunk_size,
                max_file_size_bytes=max_file_size_bytes,
            )

            if delay_seconds > 0 and attempt < retries:
                time.sleep(delay_seconds)

            stat_after = path.lstat() if not follow_symlinks else path.stat()
            if (
                stat_before.st_size == stat_after.st_size
                and stat_before.st_mtime_ns == stat_after.st_mtime_ns
            ):
                resolved = str(path.resolve(strict=False))
                created_iso = _ts_to_iso(getattr(stat_after, "st_ctime", stat_after.st_mtime))
                modified_iso = _ts_to_iso(stat_after.st_mtime)
                inode_val = getattr(stat_after, "st_ino", None)
                if inode_val == 0:
                    inode_val = None
                return FileMetadata(
                    name=path.name,
                    path=resolved,
                    extension=path.suffix.lower(),
                    size=int(stat_after.st_size),
                    sha256=digest_first,
                    created_at=created_iso,
                    modified_at=modified_iso,
                    permissions=_format_permissions(stat_after.st_mode),
                    inode=inode_val,
                )

            last_error = RuntimeError(f"File modified during hashing (attempt {attempt}): {path}")
            logger.debug("File changed during hashing: %s (attempt %d/%d)", path, attempt, retries)
        except (FileNotFoundError, PermissionError, IsADirectoryError, ValueError):
            raise
        except OSError as exc:
            last_error = exc
            logger.warning("Transient OS error hashing %s (attempt %d/%d): %s", path, attempt, retries, exc)
            if delay_seconds > 0 and attempt < retries:
                time.sleep(delay_seconds)

    if last_error is not None:
        raise last_error
    raise RuntimeError(f"Unable to obtain stable hash for {path}")


def is_readable_file(file_path: str | Path) -> bool:
    return os.path.isfile(file_path) and os.access(file_path, os.R_OK)
