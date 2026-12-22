"""Alert persistence, acknowledgement, resolution, and history management."""

from __future__ import annotations

import logging
from typing import Optional

from core.alert_engine import AlertEngine, GeneratedAlert
from core.event_processor import IntegrityEvent
from core.hasher import utc_now_iso
from database.alert_models import Alert, AlertHistory
from database.db import DatabaseManager
from services.notification import NotificationService

logger = logging.getLogger("fileguard.alert_manager")


class AlertManager:
    def __init__(
        self,
        db: DatabaseManager,
        alert_engine: AlertEngine,
        notifier: NotificationService,
    ) -> None:
        self.db = db
        self.alert_engine = alert_engine
        self.notifier = notifier

    def handle_event(self, event: IntegrityEvent) -> Optional[GeneratedAlert]:
        generated = self.alert_engine.evaluate(event)
        if generated is None:
            return None

        with self.db.session_scope() as session:
            row = Alert(
                alert_id=generated.alert_id,
                event_id=generated.event_id,
                rule_id=generated.rule_id,
                severity=generated.severity,
                title=generated.title,
                description=generated.description,
                file_path=generated.file_path,
                timestamp=generated.timestamp,
                acknowledged=False,
                resolved=False,
                notification_suppressed=generated.notification_suppressed,
            )
            session.add(row)
            session.add(
                AlertHistory(
                    alert_id=generated.alert_id,
                    action="CREATED",
                    actor="alert_engine",
                    note=f"Generated with severity {generated.severity} for event {generated.event_id}.",
                    timestamp=generated.timestamp,
                )
            )

        self.notifier.dispatch(generated)
        return generated

    def acknowledge(self, alert_id: str, actor: str = "local_admin", note: str = "") -> bool:
        now = utc_now_iso()
        with self.db.session_scope() as session:
            row = session.get(Alert, alert_id)
            if row is None:
                return False
            row.acknowledged = True
            row.acknowledged_at = now
            row.acknowledged_by = actor
            session.add(
                AlertHistory(
                    alert_id=alert_id,
                    action="ACKNOWLEDGED",
                    actor=actor,
                    note=note or "Alert acknowledged via dashboard.",
                    timestamp=now,
                )
            )
        return True

    def resolve(self, alert_id: str, actor: str = "local_admin", note: str = "") -> bool:
        now = utc_now_iso()
        with self.db.session_scope() as session:
            row = session.get(Alert, alert_id)
            if row is None:
                return False
            if not row.acknowledged:
                row.acknowledged = True
                row.acknowledged_at = now
                row.acknowledged_by = actor
            row.resolved = True
            row.resolved_at = now
            row.resolved_by = actor
            session.add(
                AlertHistory(
                    alert_id=alert_id,
                    action="RESOLVED",
                    actor=actor,
                    note=note or "Alert resolved via dashboard.",
                    timestamp=now,
                )
            )
        return True
