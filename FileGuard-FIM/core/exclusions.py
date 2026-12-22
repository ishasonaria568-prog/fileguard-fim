"""Exclusion filtering for temporary files, app internals, and user-configured rules."""

from __future__ import annotations

import fnmatch
from pathlib import Path
from typing import Iterable, List, Optional


class ExclusionMatcher:
    """Matches paths against excluded directory names, glob patterns, and protected app roots."""

    def __init__(
        self,
        excluded_patterns: Optional[Iterable[str]] = None,
        excluded_directories: Optional[Iterable[str]] = None,
        internal_roots: Optional[Iterable[str | Path]] = None,
    ) -> None:
        self.excluded_patterns: List[str] = [p.strip() for p in (excluded_patterns or []) if p and p.strip()]
        self.excluded_directories: List[str] = [d.strip().lower() for d in (excluded_directories or []) if d and d.strip()]
        self.internal_roots: List[Path] = [Path(r).resolve(strict=False) for r in (internal_roots or [])]

    def update(
        self,
        excluded_patterns: Optional[Iterable[str]] = None,
        excluded_directories: Optional[Iterable[str]] = None,
    ) -> None:
        if excluded_patterns is not None:
            self.excluded_patterns = [p.strip() for p in excluded_patterns if p and p.strip()]
        if excluded_directories is not None:
            self.excluded_directories = [d.strip().lower() for d in excluded_directories if d and d.strip()]

    def is_internal_path(self, candidate: str | Path) -> bool:
        resolved = Path(candidate).resolve(strict=False)
        for root in self.internal_roots:
            try:
                resolved.relative_to(root)
                return True
            except ValueError:
                continue
        return False

    def is_excluded(self, candidate: str | Path) -> bool:
        path = Path(candidate)
        resolved = path.resolve(strict=False)

        if self.is_internal_path(resolved):
            return True

        parts_lower = [part.lower() for part in resolved.parts]
        for excluded_dir in self.excluded_directories:
            if excluded_dir in parts_lower:
                return True

        name = resolved.name
        posix_path = resolved.as_posix()
        name_lower = name.lower()
        posix_lower = posix_path.lower()

        for pattern in self.excluded_patterns:
            pat_lower = pattern.lower()
            if fnmatch.fnmatch(name_lower, pat_lower) or fnmatch.fnmatch(posix_lower, pat_lower):
                return True
            if "/" in pat_lower or "\\" in pat_lower:
                normalized_pat = pat_lower.replace("\\", "/")
                if fnmatch.fnmatch(posix_lower, f"*{normalized_pat}") or fnmatch.fnmatch(posix_lower, normalized_pat):
                    return True

        return False
