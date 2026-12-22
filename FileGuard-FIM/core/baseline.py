"""Trusted baseline management with explicit authorization and audit tracking."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Dict, Iterable, List, Optional

from core.hasher import FileMetadata, utc_now_iso

logger = logging.getLogger("fileguard.baseline")


@dataclass
class BaselineChangeRecord:
    path: str
    action: str  # INITIAL, AUTHORIZED_UPDATE, AUTHORIZED_REMOVAL
    previous_hash: Optional[str]
    new_hash: Optional[str]
    authorized_by: str
    reason: str
    timestamp: str


class BaselineManager:
    """
    Manages the trusted baseline independently from current inventory.
    Never silently replaces a baseline entry on integrity violations.
    """

    def __init__(self, initial_entries: Optional[Dict[str, Dict[str, object]]] = None) -> None:
        self._entries: Dict[str, Dict[str, object]] = dict(initial_entries or {})

    def load(self, entries: Dict[str, Dict[str, object]]) -> None:
        self._entries = dict(entries)

    def get(self, path: str) -> Optional[Dict[str, object]]:
        return self._entries.get(path)

    def all_entries(self) -> Dict[str, Dict[str, object]]:
        return dict(self._entries)

    def count(self) -> int:
        return len(self._entries)

    def create_initial_baseline(
        self,
        metadata_list: Iterable[FileMetadata],
        authorized_by: str = "system_initial_scan",
    ) -> List[BaselineChangeRecord]:
        """Populate baseline records only for paths that do not already exist."""
        now = utc_now_iso()
        records: List[BaselineChangeRecord] = []
        for meta in metadata_list:
            if meta.path in self._entries:
                continue
            self._entries[meta.path] = {
                "path": meta.path,
                "name": meta.name,
                "extension": meta.extension,
                "size": meta.size,
                "sha256": meta.sha256,
                "permissions": meta.permissions,
                "created_at": meta.created_at,
                "modified_at": meta.modified_at,
                "baseline_created_at": now,
                "authorized_by": authorized_by,
                "version": 1,
            }
            records.append(
                BaselineChangeRecord(
                    path=meta.path,
                    action="INITIAL",
                    previous_hash=None,
                    new_hash=meta.sha256,
                    authorized_by=authorized_by,
                    reason="Initial baseline creation",
                    timestamp=now,
                )
            )
        return records

    def authorize_update(
        self,
        meta: FileMetadata,
        authorized_by: str,
        reason: str = "Explicit user authorization",
    ) -> BaselineChangeRecord:
        """Explicitly update or add a single file in the trusted baseline."""
        if not authorized_by or not authorized_by.strip():
            raise ValueError("authorized_by is required to update a trusted baseline.")
        now = utc_now_iso()
        existing = self._entries.get(meta.path)
        prev_hash = str(existing.get("sha256")) if existing else None
        version = int(existing.get("version", 0)) + 1 if existing else 1
        self._entries[meta.path] = {
            "path": meta.path,
            "name": meta.name,
            "extension": meta.extension,
            "size": meta.size,
            "sha256": meta.sha256,
            "permissions": meta.permissions,
            "created_at": meta.created_at,
            "modified_at": meta.modified_at,
            "baseline_created_at": now,
            "authorized_by": authorized_by.strip(),
            "version": version,
        }
        logger.info("Authorized baseline update for %s by %s", meta.path, authorized_by)
        return BaselineChangeRecord(
            path=meta.path,
            action="AUTHORIZED_UPDATE",
            previous_hash=prev_hash,
            new_hash=meta.sha256,
            authorized_by=authorized_by.strip(),
            reason=reason.strip() or "Explicit user authorization",
            timestamp=now,
        )

    def authorize_removal(
        self,
        path: str,
        authorized_by: str,
        reason: str = "Explicit user removal from baseline",
    ) -> Optional[BaselineChangeRecord]:
        if not authorized_by or not authorized_by.strip():
            raise ValueError("authorized_by is required to remove a baseline entry.")
        existing = self._entries.pop(path, None)
        if existing is None:
            return None
        now = utc_now_iso()
        logger.info("Authorized baseline removal for %s by %s", path, authorized_by)
        return BaselineChangeRecord(
            path=path,
            action="AUTHORIZED_REMOVAL",
            previous_hash=str(existing.get("sha256")),
            new_hash=None,
            authorized_by=authorized_by.strip(),
            reason=reason.strip() or "Explicit user removal from baseline",
            timestamp=now,
        )
