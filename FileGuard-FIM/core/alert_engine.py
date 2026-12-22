"""Alert generation engine with configurable severity rules and notification deduplication."""

from __future__ import annotations

import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from core.alert_rules import AlertRule, SEVERITY_ORDER
from core.event_processor import (
    EVENT_INFO_BASELINE,
    EVENT_INFO_RECOVERY,
    EVENT_INFO_SCAN,
    EVENT_INFO_STARTED,
    EVENT_INFO_STOPPED,
    IntegrityEvent,
)
from core.hasher import utc_now_iso

INFO_EVENT_TYPES = {
    EVENT_INFO_STARTED,
    EVENT_INFO_STOPPED,
    EVENT_INFO_BASELINE,
    EVENT_INFO_SCAN,
    EVENT_INFO_RECOVERY,
}


@dataclass
class GeneratedAlert:
    alert_id: str
    event_id: str
    rule_id: str
    severity: str
    title: str
    description: str
    file_path: str
    timestamp: str = field(default_factory=utc_now_iso)
    acknowledged: bool = False
    resolved: bool = False
    notification_suppressed: bool = False


class AlertEngine:
    """Evaluates confirmed integrity events against configured rules."""

    def __init__(
        self,
        rules: List[AlertRule],
        dedup_window_seconds: int = 30,
    ) -> None:
        self.rules = sorted(
            rules,
            key=lambda r: SEVERITY_ORDER.get(r.severity, 0),
            reverse=True,
        )
        self.dedup_window_seconds = max(0, int(dedup_window_seconds))
        self._lock = threading.Lock()
        self._last_notified: Dict[Tuple[str, str, str], float] = {}

    def update_rules(self, rules: List[AlertRule], dedup_window_seconds: Optional[int] = None) -> None:
        with self._lock:
            self.rules = sorted(
                rules,
                key=lambda r: SEVERITY_ORDER.get(r.severity, 0),
                reverse=True,
            )
            if dedup_window_seconds is not None:
                self.dedup_window_seconds = max(0, int(dedup_window_seconds))

    def evaluate(self, event: IntegrityEvent) -> Optional[GeneratedAlert]:
        if event.event_type in INFO_EVENT_TYPES:
            return GeneratedAlert(
                alert_id=f"alt-{uuid.uuid4().hex[:12]}",
                event_id=event.event_id,
                rule_id="system-lifecycle",
                severity="INFO",
                title=event.event_type.replace("_", " ").title(),
                description=event.details or f"System event: {event.event_type}",
                file_path=event.file_path,
                timestamp=event.timestamp,
                notification_suppressed=True,
            )

        matched_rule: Optional[AlertRule] = None
        with self._lock:
            for rule in self.rules:
                if rule.matches(event.event_type, event.file_path):
                    matched_rule = rule
                    break

        if matched_rule is None:
            return None

        suppressed = self._should_suppress_notification(
            matched_rule.id, event.event_type, event.file_path
        )
        title = f"{matched_rule.name}: {event.file_name}"
        description = matched_rule.description or f"{event.event_type} detected on {event.file_path}."
        if event.details:
            description = f"{description} {event.details}"

        return GeneratedAlert(
            alert_id=f"alt-{uuid.uuid4().hex[:12]}",
            event_id=event.event_id,
            rule_id=matched_rule.id,
            severity=matched_rule.severity,
            title=title,
            description=description,
            file_path=event.file_path,
            timestamp=event.timestamp,
            notification_suppressed=suppressed,
        )

    def _should_suppress_notification(self, rule_id: str, event_type: str, file_path: str) -> bool:
        if self.dedup_window_seconds <= 0:
            return False
        now = time.monotonic()
        key = (rule_id, event_type, file_path)
        with self._lock:
            cutoff = now - max(self.dedup_window_seconds * 4, 120)
            for k in [k for k, ts in self._last_notified.items() if ts < cutoff]:
                del self._last_notified[k]
            prev = self._last_notified.get(key)
            if prev is not None and (now - prev) < self.dedup_window_seconds:
                return True
            self._last_notified[key] = now
            return False
