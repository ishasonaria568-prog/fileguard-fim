"""Independent periodic reconciliation scanner comparing filesystem state to inventory."""

from __future__ import annotations

import logging
import threading
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional

from core.event_processor import (
    EVENT_CREATED,
    EVENT_DELETED,
    EVENT_MODIFIED,
    EVENT_PERMISSION_CHANGED,
    EVENT_RENAMED,
    EventProcessor,
    IntegrityEvent,
)
from core.hasher import FileMetadata
from core.scanner import DirectoryScanner, ScanResult

logger = logging.getLogger("fileguard.reconciler")


@dataclass
class ReconciliationOutcome:
    scan_result: ScanResult
    events: List[IntegrityEvent] = field(default_factory=list)
    updated_inventory: Dict[str, FileMetadata] = field(default_factory=dict)
    deleted_paths: List[str] = field(default_factory=list)
    missed_events_recovered: int = 0


class ReconciliationEngine:
    """
    Prevents overlapping scans and detects any changes missed by Watchdog
    or occurring while the monitoring service was stopped.
    """

    def __init__(
        self,
        scanner: DirectoryScanner,
        event_processor: EventProcessor,
    ) -> None:
        self.scanner = scanner
        self.event_processor = event_processor
        self._scan_lock = threading.Lock()

    @property
    def is_running(self) -> bool:
        return self._scan_lock.locked()

    def reconcile(
        self,
        target_paths: Iterable[str],
        current_inventory: Dict[str, Dict[str, object]],
        source: str = "RECONCILIATION",
    ) -> Optional[ReconciliationOutcome]:
        if not self._scan_lock.acquire(blocking=False):
            logger.info("Skipping reconciliation scan because another scan is already running.")
            return None

        try:
            scan_result = self.scanner.scan_targets(target_paths)
            outcome = ReconciliationOutcome(
                scan_result=scan_result,
                updated_inventory=dict(scan_result.files),
            )

            seen_paths = set(scan_result.files.keys())
            existing_paths = set(current_inventory.keys())

            added_paths = sorted(seen_paths - existing_paths)
            removed_paths = sorted(existing_paths - seen_paths)
            common_paths = sorted(seen_paths & existing_paths)

            # Correlate unambiguous renames (exact SHA-256 + non-zero size match, 1-to-1)
            unmatched_added = list(added_paths)
            unmatched_removed = list(removed_paths)
            removed_by_hash: Dict[str, List[str]] = {}
            for rpath in removed_paths:
                inv = current_inventory.get(rpath, {})
                h = str(inv.get("sha256") or "")
                sz = int(inv.get("size") or 0)
                if h and sz > 0:
                    removed_by_hash.setdefault(f"{h}|{sz}", []).append(rpath)

            for apath in list(added_paths):
                meta = scan_result.files[apath]
                if not meta.sha256 or meta.size <= 0:
                    continue
                sig = f"{meta.sha256}|{meta.size}"
                candidates = removed_by_hash.get(sig, [])
                if len(candidates) == 1:
                    old_path = candidates.pop(0)
                    unmatched_added.remove(apath)
                    unmatched_removed.remove(old_path)
                    inv = current_inventory.get(old_path, {})
                    outcome.deleted_paths.append(old_path)
                    outcome.events.append(
                        self.event_processor.build_event(
                            event_type=EVENT_RENAMED,
                            file_path=apath,
                            previous_path=old_path,
                            previous_hash=str(inv.get("sha256") or ""),
                            current_hash=meta.sha256,
                            file_size=meta.size,
                            source=source,
                            verification_status="CONFIRMED",
                            details=f"Reconciliation correlated move/rename from {old_path}.",
                        )
                    )

            for apath in unmatched_added:
                meta = scan_result.files[apath]
                outcome.events.append(
                    self.event_processor.build_event(
                        event_type=EVENT_CREATED,
                        file_path=apath,
                        previous_hash=None,
                        current_hash=meta.sha256,
                        file_size=meta.size,
                        source=source,
                        verification_status="CONFIRMED",
                        details="New file detected during reconciliation scan.",
                        permissions_after=meta.permissions,
                    )
                )

            # Only report deletions for directories that completed scanning cleanly
            error_roots = {err.path for err in scan_result.errors if err.error_type in ("PATH_MISSING", "PermissionError")}
            for rpath in unmatched_removed:
                blocked_by_error = any(rpath == er or rpath.startswith(er.rstrip("/\\") + "/") or rpath.startswith(er.rstrip("/\\") + "\\") for er in error_roots)
                if blocked_by_error:
                    logger.warning("Skipping deletion report for %s due to scan access error.", rpath)
                    continue
                inv = current_inventory.get(rpath, {})
                outcome.deleted_paths.append(rpath)
                outcome.events.append(
                    self.event_processor.build_event(
                        event_type=EVENT_DELETED,
                        file_path=rpath,
                        previous_hash=str(inv.get("sha256") or "") or None,
                        current_hash=None,
                        file_size=int(inv.get("size") or 0),
                        source=source,
                        verification_status="CONFIRMED",
                        details="File missing during reconciliation scan.",
                        permissions_before=str(inv.get("permissions") or "") or None,
                    )
                )

            for cpath in common_paths:
                meta = scan_result.files[cpath]
                inv = current_inventory.get(cpath, {})
                prev_hash = str(inv.get("sha256") or "")
                prev_perms = str(inv.get("permissions") or "") or None

                if prev_hash and meta.sha256 != prev_hash:
                    outcome.events.append(
                        self.event_processor.build_event(
                            event_type=EVENT_MODIFIED,
                            file_path=cpath,
                            previous_hash=prev_hash,
                            current_hash=meta.sha256,
                            file_size=meta.size,
                            source=source,
                            verification_status="CONFIRMED",
                            details="SHA-256 mismatch detected during reconciliation scan.",
                            permissions_before=prev_perms,
                            permissions_after=meta.permissions,
                        )
                    )
                elif prev_perms and meta.permissions and prev_perms != meta.permissions:
                    outcome.events.append(
                        self.event_processor.build_event(
                            event_type=EVENT_PERMISSION_CHANGED,
                            file_path=cpath,
                            previous_hash=prev_hash or meta.sha256,
                            current_hash=meta.sha256,
                            file_size=meta.size,
                            source=source,
                            verification_status="CONFIRMED",
                            details=f"Permissions changed from {prev_perms} to {meta.permissions}.",
                            permissions_before=prev_perms,
                            permissions_after=meta.permissions,
                        )
                    )

            outcome.missed_events_recovered = len(outcome.events)
            return outcome
        finally:
            self._scan_lock.release()
