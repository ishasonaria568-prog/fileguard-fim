"""Safe cross-platform directory scanner with error tracking and incomplete-scan flags."""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, Iterable, List, Optional

from core.exclusions import ExclusionMatcher
from core.hasher import (
    DEFAULT_CHUNK_SIZE,
    FileMetadata,
    collect_stable_file_metadata,
    utc_now_iso,
)

logger = logging.getLogger("fileguard.scanner")


@dataclass
class ScanError:
    path: str
    error_type: str
    message: str


@dataclass
class ScanResult:
    started_at: str
    finished_at: str
    complete: bool
    files: Dict[str, FileMetadata] = field(default_factory=dict)
    directories: List[str] = field(default_factory=list)
    errors: List[ScanError] = field(default_factory=list)
    skipped_count: int = 0
    scanned_paths: List[str] = field(default_factory=list)

    @property
    def status(self) -> str:
        if not self.complete:
            return "INCOMPLETE"
        if self.errors:
            return "COMPLETED_WITH_ERRORS"
        return "COMPLETED"


class DirectoryScanner:
    """Recursively scans explicitly configured files and directories."""

    def __init__(
        self,
        exclusions: ExclusionMatcher,
        chunk_size: int = DEFAULT_CHUNK_SIZE,
        stable_delay_ms: int = 100,
        retries: int = 3,
        follow_symlinks: bool = False,
        max_file_size_mb: int = 512,
    ) -> None:
        self.exclusions = exclusions
        self.chunk_size = chunk_size
        self.stable_delay_ms = stable_delay_ms
        self.retries = retries
        self.follow_symlinks = follow_symlinks
        self.max_file_size_bytes = max(1, max_file_size_mb) * 1024 * 1024

    def scan_targets(self, target_paths: Iterable[str | Path]) -> ScanResult:
        started_at = utc_now_iso()
        result = ScanResult(started_at=started_at, finished_at=started_at, complete=True)

        for raw_target in target_paths:
            target = Path(raw_target).resolve(strict=False)
            result.scanned_paths.append(str(target))

            if not target.exists():
                result.complete = False
                msg = f"Monitored path does not exist or is inaccessible: {target}"
                logger.error(msg)
                result.errors.append(ScanError(path=str(target), error_type="PATH_MISSING", message=msg))
                continue

            if not self.follow_symlinks and target.is_symlink():
                result.skipped_count += 1
                logger.info("Skipping symlink target per policy: %s", target)
                continue

            if target.is_file():
                self._scan_single_file(target, result)
                continue

            if target.is_dir():
                self._scan_directory(target, result)
                continue

            result.complete = False
            msg = f"Unsupported filesystem object: {target}"
            logger.warning(msg)
            result.errors.append(ScanError(path=str(target), error_type="UNSUPPORTED_TYPE", message=msg))

        result.finished_at = utc_now_iso()
        return result

    def _scan_directory(self, root: Path, result: ScanResult) -> None:
        def _on_walk_error(exc: OSError) -> None:
            result.complete = False
            err_path = str(getattr(exc, "filename", None) or root)
            logger.error("Directory walk error at %s: %s", err_path, exc)
            result.errors.append(
                ScanError(path=err_path, error_type=type(exc).__name__, message=str(exc))
            )

        try:
            for dirpath, dirnames, filenames in os.walk(
                root,
                topdown=True,
                followlinks=self.follow_symlinks,
                onerror=_on_walk_error,
            ):
                current_dir = Path(dirpath).resolve(strict=False)

                if self.exclusions.is_excluded(current_dir) and current_dir != root:
                    dirnames[:] = []
                    result.skipped_count += 1
                    continue

                filtered_dirs: List[str] = []
                for dname in dirnames:
                    candidate_dir = current_dir / dname
                    if self.exclusions.is_excluded(candidate_dir):
                        result.skipped_count += 1
                        continue
                    if not self.follow_symlinks and candidate_dir.is_symlink():
                        result.skipped_count += 1
                        continue
                    filtered_dirs.append(dname)
                    result.directories.append(str(candidate_dir.resolve(strict=False)))
                dirnames[:] = filtered_dirs

                for fname in filenames:
                    candidate_file = current_dir / fname
                    self._scan_single_file(candidate_file, result)
        except OSError as exc:
            result.complete = False
            logger.error("Fatal error scanning directory %s: %s", root, exc)
            result.errors.append(
                ScanError(path=str(root), error_type=type(exc).__name__, message=str(exc))
            )

    def _scan_single_file(self, candidate: Path, result: ScanResult) -> None:
        if self.exclusions.is_excluded(candidate):
            result.skipped_count += 1
            return

        if not self.follow_symlinks and candidate.is_symlink():
            result.skipped_count += 1
            return

        try:
            meta = collect_stable_file_metadata(
                candidate,
                chunk_size=self.chunk_size,
                stable_delay_ms=self.stable_delay_ms,
                retries=self.retries,
                follow_symlinks=self.follow_symlinks,
                max_file_size_bytes=self.max_file_size_bytes,
            )
            result.files[meta.path] = meta
        except FileNotFoundError:
            logger.warning("File disappeared while scanning: %s", candidate)
            result.skipped_count += 1
        except PermissionError as exc:
            result.complete = False
            logger.error("Permission denied reading %s: %s", candidate, exc)
            result.errors.append(
                ScanError(path=str(candidate), error_type="PermissionError", message=str(exc))
            )
        except (ValueError, OSError, RuntimeError) as exc:
            result.complete = False
            logger.error("Failed scanning %s: %s", candidate, exc)
            result.errors.append(
                ScanError(path=str(candidate), error_type=type(exc).__name__, message=str(exc))
            )
