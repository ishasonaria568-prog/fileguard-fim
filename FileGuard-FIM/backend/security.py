"""Input validation, safe path checks, and security headers for Flask API."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Tuple

from flask import Response

from core.alert_rules import VALID_SEVERITIES


def validate_monitored_path(raw_path: str, app_base_dir: Path) -> Tuple[bool, str]:
    if not raw_path or not isinstance(raw_path, str):
        return False, "Monitoring path must be a non-empty string."

    cleaned = raw_path.strip()
    if "\x00" in cleaned:
        return False, "Monitoring path contains invalid null byte."

    candidate = Path(cleaned).expanduser()
    try:
        resolved = candidate.resolve(strict=False)
    except OSError as exc:
        return False, f"Invalid path syntax: {exc}"

    if not resolved.exists():
        return False, f"Path does not exist: {resolved}"

    if not (resolved.is_dir() or resolved.is_file()):
        return False, f"Path must be a regular file or directory: {resolved}"

    # Refuse monitoring filesystem roots directly to prevent uncontrolled OS-wide scans
    if resolved == Path(resolved.anchor):
        return False, "Refusing to monitor the entire filesystem root directory."

    # Refuse monitoring the app's own internal database/logs directories
    for internal in (app_base_dir / "data", app_base_dir / "logs"):
        internal_resolved = internal.resolve(strict=False)
        if resolved == internal_resolved:
            return False, f"Cannot monitor internal application directory: {internal_resolved}"
        try:
            resolved.relative_to(internal_resolved)
            return False, f"Cannot monitor path inside internal directory: {internal_resolved}"
        except ValueError:
            continue

    if not os.access(resolved, os.R_OK):
        return False, f"Path is not readable by the current user: {resolved}"

    return True, str(resolved)


def validate_interval(value: object, min_seconds: int = 10, max_seconds: int = 86400) -> Tuple[bool, int]:
    try:
        parsed = int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return False, 0
    if parsed < min_seconds or parsed > max_seconds:
        return False, 0
    return True, parsed


def validate_severity(value: object) -> bool:
    return isinstance(value, str) and value.upper() in VALID_SEVERITIES


def apply_security_headers(response: Response) -> Response:
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Referrer-Policy"] = "same-origin"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; "
        "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'; "
        "font-src 'self' https://fonts.gstatic.com; "
        "img-src 'self' data:; "
        "connect-src 'self';"
    )
    return response
