"""Integrity comparison helpers comparing current metadata against baseline records."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, Optional

from core.hasher import FileMetadata

STATUS_MATCH = "MATCH"
STATUS_MODIFIED = "MODIFIED"
STATUS_NEW = "NEW"
STATUS_DELETED = "DELETED"
STATUS_PERMISSION_CHANGED = "PERMISSION_CHANGED"
STATUS_ERROR = "ERROR"


@dataclass(frozen=True)
class IntegrityCheckResult:
    path: str
    status: str
    previous_hash: Optional[str]
    current_hash: Optional[str]
    previous_permissions: Optional[str]
    current_permissions: Optional[str]
    details: str


def compare_with_baseline(
    baseline_record: Optional[Dict[str, object]],
    current: Optional[FileMetadata],
    path: str,
) -> IntegrityCheckResult:
    """Compare a file's current metadata with its trusted baseline record."""
    if baseline_record is None and current is not None:
        return IntegrityCheckResult(
            path=path,
            status=STATUS_NEW,
            previous_hash=None,
            current_hash=current.sha256,
            previous_permissions=None,
            current_permissions=current.permissions,
            details="File is not present in the trusted baseline.",
        )

    if baseline_record is not None and current is None:
        return IntegrityCheckResult(
            path=path,
            status=STATUS_DELETED,
            previous_hash=str(baseline_record.get("sha256") or ""),
            current_hash=None,
            previous_permissions=baseline_record.get("permissions") if isinstance(baseline_record.get("permissions"), str) else None,
            current_permissions=None,
            details="Baseline file is missing from the filesystem.",
        )

    if baseline_record is None and current is None:
        return IntegrityCheckResult(
            path=path,
            status=STATUS_ERROR,
            previous_hash=None,
            current_hash=None,
            previous_permissions=None,
            current_permissions=None,
            details="Neither baseline nor current metadata available.",
        )

    assert baseline_record is not None and current is not None
    base_hash = str(baseline_record.get("sha256") or "")
    base_perms = baseline_record.get("permissions") if isinstance(baseline_record.get("permissions"), str) else None

    if current.sha256 != base_hash:
        return IntegrityCheckResult(
            path=path,
            status=STATUS_MODIFIED,
            previous_hash=base_hash,
            current_hash=current.sha256,
            previous_permissions=base_perms,
            current_permissions=current.permissions,
            details="SHA-256 digest differs from trusted baseline.",
        )

    if base_perms and current.permissions and base_perms != current.permissions:
        return IntegrityCheckResult(
            path=path,
            status=STATUS_PERMISSION_CHANGED,
            previous_hash=base_hash,
            current_hash=current.sha256,
            previous_permissions=base_perms,
            current_permissions=current.permissions,
            details=f"File permissions changed from {base_perms} to {current.permissions}.",
        )

    return IntegrityCheckResult(
        path=path,
        status=STATUS_MATCH,
        previous_hash=base_hash,
        current_hash=current.sha256,
        previous_permissions=base_perms,
        current_permissions=current.permissions,
        details="File matches trusted baseline.",
    )
