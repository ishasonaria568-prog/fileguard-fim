"""SQLAlchemy ORM model for alerts and alert lifecycle history."""

from __future__ import annotations

from sqlalchemy import Boolean, Column, ForeignKey, Index, Integer, String, Text

from database.models import Base


class Alert(Base):
    __tablename__ = "alerts"

    alert_id = Column(String(64), primary_key=True)
    event_id = Column(String(64), ForeignKey("events.event_id", ondelete="CASCADE"), nullable=False, index=True)
    rule_id = Column(String(128), nullable=False, index=True)
    severity = Column(String(32), nullable=False, index=True)
    title = Column(String(512), nullable=False)
    description = Column(Text, nullable=False, default="")
    file_path = Column(String(1024), nullable=False, index=True)
    timestamp = Column(String(64), nullable=False, index=True)
    acknowledged = Column(Boolean, nullable=False, default=False, index=True)
    acknowledged_at = Column(String(64), nullable=True)
    acknowledged_by = Column(String(255), nullable=True)
    resolved = Column(Boolean, nullable=False, default=False, index=True)
    resolved_at = Column(String(64), nullable=True)
    resolved_by = Column(String(255), nullable=True)
    notification_suppressed = Column(Boolean, nullable=False, default=False)

    __table_args__ = (
        Index("ix_alerts_severity_resolved", "severity", "resolved"),
    )


class AlertHistory(Base):
    __tablename__ = "alert_history"

    id = Column(Integer, primary_key=True, autoincrement=True)
    alert_id = Column(String(64), ForeignKey("alerts.alert_id", ondelete="CASCADE"), nullable=False, index=True)
    action = Column(String(64), nullable=False)
    actor = Column(String(255), nullable=False)
    note = Column(Text, nullable=False, default="")
    timestamp = Column(String(64), nullable=False, index=True)
