"""Configurable alert rule definitions and pattern matching."""

from __future__ import annotations

import fnmatch
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional

SEVERITY_ORDER = {"INFO": 0, "LOW": 1, "MEDIUM": 2, "HIGH": 3, "CRITICAL": 4}
VALID_SEVERITIES = set(SEVERITY_ORDER.keys())


@dataclass
class AlertRule:
    id: str
    name: str
    severity: str
    event_types: List[str] = field(default_factory=list)
    path_patterns: List[str] = field(default_factory=lambda: ["*"])
    description: str = ""
    enabled: bool = True

    def matches(self, event_type: str, file_path: str) -> bool:
        if not self.enabled:
            return False
        if self.event_types and event_type.upper() not in {t.upper() for t in self.event_types}:
            return False

        p = Path(file_path)
        name_lower = p.name.lower()
        full_lower = p.as_posix().lower()
        for pattern in self.path_patterns:
            pat = pattern.strip().lower()
            if not pat or pat == "*":
                return True
            if fnmatch.fnmatch(name_lower, pat) or fnmatch.fnmatch(full_lower, pat):
                return True
        return False

    def to_dict(self) -> Dict[str, object]:
        return {
            "id": self.id,
            "name": self.name,
            "enabled": self.enabled,
            "event_types": list(self.event_types),
            "path_patterns": list(self.path_patterns),
            "severity": self.severity,
            "description": self.description,
        }

    @classmethod
    def from_dict(cls, data: Dict[str, object]) -> "AlertRule":
        severity = str(data.get("severity", "MEDIUM")).upper()
        if severity not in VALID_SEVERITIES:
            severity = "MEDIUM"
        return cls(
            id=str(data.get("id", "custom-rule")),
            name=str(data.get("name", "Custom Rule")),
            severity=severity,
            event_types=[str(x).upper() for x in (data.get("event_types") or []) if isinstance(x, str)],  # type: ignore[union-attr]
            path_patterns=[str(x) for x in (data.get("path_patterns") or ["*"]) if isinstance(x, str)],  # type: ignore[union-attr]
            description=str(data.get("description", "")),
            enabled=bool(data.get("enabled", True)),
        )


def load_rules(raw_rules: Optional[List[Dict[str, object]]]) -> List[AlertRule]:
    if not raw_rules:
        return []
    return [AlertRule.from_dict(r) for r in raw_rules]
