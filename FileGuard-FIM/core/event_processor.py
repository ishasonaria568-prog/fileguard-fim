"""Event deduplication, rename correlation, and structured integrity event processing."""

from __future__ import annotations

import logging
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional

from core.hasher import utc_now_iso

logger = logging.getLogger("fileguard.events")

EVENT_CREATED = "CREATED"
EVENT_MODIFIED = "MODIFIED"
EVENT_DELETED = "DELETED"
EVENT_RENAMED = "RENAMED"
EVENT_DIR_CREATED = "DIRECTORY_CREATED"
EVENT_DIR_DELETED = "DIRECTORY_DELETED"
EVENT_PERMISSION_CHANGED = "PERMISSION_CHANGED"
EVENT_INFO_STARTED = "MONITORING_STARTED"
EVENT_INFO_STOPPED = "MONITORING_STOPPED"
EVENT_INFO_BASELINE = "BASELINE_CREATED"
EVENT_INFO_SCAN = "SCAN_COMPLETED"
EVENT_INFO_RECOVERY = "RECOVERY_SCAN_COMPLETED"


@dataclass
class IntegrityEvent:
    event_id: str
    event_type: str
    file_path: str
    file_name: str
    previous_path: Optional[str] = None
    previous_hash: Optional[str] = None
    current_hash: Optional[str] = None
    file_size: int = 0
    timestamp: str = field(default_factory=utc_now_iso)
    source: str = "WATCHDOG"
    verification_status: str = "CONFIRMED"
    details: str = ""
    permissions_before: Optional[str] = None
    permissions_after: Optional[str] = None


@dataclass
class _PendingDelete:
    file_path: str
    previous_hash: Optional[str]
    file_size: int
    inode: Optional[int]
    timestamp_mono: float
    source: str


class EventProcessor:
    """
    Thread-safe processor that deduplicates noisy filesystem notifications
    and correlates delete+create pairs into RENAMED events only when hash/inode
    evidence establishes strong confidence.
    """

    def __init__(
        self,
        debounce_ms: int = 350,
        rename_window_ms: int = 1500,
    ) -> None:
        self.debounce_seconds = max(0.0, debounce_ms / 1000.0)
        self.rename_window_seconds = max(0.2, rename_window_ms / 1000.0)
        self._lock = threading.Lock()
        self._recent_fingerprints: Dict[str, float] = {}
        self._pending_deletes: List[_PendingDelete] = []

    def is_duplicate(
        self,
        event_type: str,
        file_path: str,
        current_hash: Optional[str] = None,
    ) -> bool:
        now = time.monotonic()
        key = f"{event_type}|{file_path}|{current_hash or ''}"
        with self._lock:
            self._prune_fingerprints(now)
            prev = self._recent_fingerprints.get(key)
            if prev is not None and (now - prev) < self.debounce_seconds:
                return True
            self._recent_fingerprints[key] = now
            return False

    def _prune_fingerprints(self, now: float) -> None:
        cutoff = now - max(self.debounce_seconds * 4, 2.0)
        stale = [k for k, ts in self._recent_fingerprints.items() if ts < cutoff]
        for k in stale:
            del self._recent_fingerprints[k]

    def build_event(
        self,
        event_type: str,
        file_path: str,
        source: str = "WATCHDOG",
        previous_hash: Optional[str] = None,
        current_hash: Optional[str] = None,
        previous_path: Optional[str] = None,
        file_size: int = 0,
        verification_status: str = "CONFIRMED",
        details: str = "",
        permissions_before: Optional[str] = None,
        permissions_after: Optional[str] = None,
    ) -> IntegrityEvent:
        resolved = str(Path(file_path).resolve(strict=False))
        return IntegrityEvent(
            event_id=f"evt-{uuid.uuid4().hex[:12]}",
            event_type=event_type,
            file_path=resolved,
            file_name=Path(resolved).name,
            previous_path=previous_path,
            previous_hash=previous_hash,
            current_hash=current_hash,
            file_size=int(file_size or 0),
            timestamp=utc_now_iso(),
            source=source,
            verification_status=verification_status,
            details=details,
            permissions_before=permissions_before,
            permissions_after=permissions_after,
        )

    def record_pending_delete(
        self,
        file_path: str,
        previous_hash: Optional[str],
        file_size: int,
        inode: Optional[int] = None,
        source: str = "WATCHDOG",
    ) -> None:
        now = time.monotonic()
        with self._lock:
            self._pending_deletes.append(
                _PendingDelete(
                    file_path=str(Path(file_path).resolve(strict=False)),
                    previous_hash=previous_hash,
                    file_size=file_size,
                    inode=inode,
                    timestamp_mono=now,
                    source=source,
                )
            )

    def try_correlate_rename(
        self,
        new_path: str,
        new_hash: Optional[str],
        new_size: int,
        new_inode: Optional[int] = None,
        source: str = "WATCHDOG",
    ) -> Optional[IntegrityEvent]:
        """Match a newly created file to a recent deletion using inode or SHA-256 + size."""
        now = time.monotonic()
        resolved_new = str(Path(new_path).resolve(strict=False))
        with self._lock:
            best_idx: Optional[int] = None
            for idx, pending in enumerate(self._pending_deletes):
                if (now - pending.timestamp_mono) > self.rename_window_seconds:
                    continue
                if pending.file_path == resolved_new:
                    continue
                same_inode = (
                    new_inode is not None
                    and pending.inode is not None
                    and new_inode == pending.inode
                )
                same_hash_and_size = (
                    bool(new_hash)
                    and bool(pending.previous_hash)
                    and new_hash == pending.previous_hash
                    and new_size == pending.file_size
                    and new_size > 0
                )
                if same_inode or same_hash_and_size:
                    best_idx = idx
                    break

            if best_idx is None:
                return None

            matched = self._pending_deletes.pop(best_idx)
            reason = "inode match" if (new_inode and matched.inode == new_inode) else "identical SHA-256 and file size"
            return self.build_event(
                event_type=EVENT_RENAMED,
                file_path=resolved_new,
                previous_path=matched.file_path,
                previous_hash=matched.previous_hash,
                current_hash=new_hash,
                file_size=new_size,
                source=source,
                verification_status="CONFIRMED",
                details=f"Correlated rename from {matched.file_path} ({reason}).",
            )

    def flush_expired_deletes(self) -> List[IntegrityEvent]:
        now = time.monotonic()
        expired_events: List[IntegrityEvent] = []
        with self._lock:
            remaining: List[_PendingDelete] = []
            for pending in self._pending_deletes:
                if (now - pending.timestamp_mono) >= self.rename_window_seconds:
                    expired_events.append(
                        self.build_event(
                            event_type=EVENT_DELETED,
                            file_path=pending.file_path,
                            previous_hash=pending.previous_hash,
                            current_hash=None,
                            file_size=pending.file_size,
                            source=pending.source,
                            verification_status="CONFIRMED",
                            details="File deletion confirmed after rename correlation window.",
                        )
                    )
                else:
                    remaining.append(pending)
            self._pending_deletes = remaining
        return expired_events
