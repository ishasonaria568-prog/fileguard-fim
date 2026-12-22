"""SQLAlchemy ORM models for FileGuard FIM core state."""

from __future__ import annotations

from sqlalchemy import (
    Boolean,
    Column,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    pass


class MonitoredPath(Base):
    __tablename__ = "monitored_paths"

    id = Column(Integer, primary_key=True, autoincrement=True)
    path = Column(String(1024), unique=True, nullable=False, index=True)
    label = Column(String(255), nullable=False, default="")
    enabled = Column(Boolean, nullable=False, default=True)
    is_critical = Column(Boolean, nullable=False, default=False)
    recursive = Column(Boolean, nullable=False, default=True)
    created_at = Column(String(64), nullable=False)
    updated_at = Column(String(64), nullable=False)


class FileInventory(Base):
    __tablename__ = "file_inventory"

    id = Column(Integer, primary_key=True, autoincrement=True)
    path = Column(String(1024), unique=True, nullable=False, index=True)
    name = Column(String(512), nullable=False, index=True)
    extension = Column(String(64), nullable=False, default="", index=True)
    size = Column(Integer, nullable=False, default=0)
    sha256 = Column(String(64), nullable=False, index=True)
    permissions = Column(String(32), nullable=True)
    inode = Column(Integer, nullable=True)
    baseline_status = Column(String(32), nullable=False, default="NEW", index=True)
    created_at = Column(String(64), nullable=True)
    modified_at = Column(String(64), nullable=False)
    last_scanned_at = Column(String(64), nullable=False)


class BaselineEntry(Base):
    __tablename__ = "baselines"

    id = Column(Integer, primary_key=True, autoincrement=True)
    path = Column(String(1024), unique=True, nullable=False, index=True)
    name = Column(String(512), nullable=False)
    extension = Column(String(64), nullable=False, default="")
    size = Column(Integer, nullable=False, default=0)
    sha256 = Column(String(64), nullable=False, index=True)
    permissions = Column(String(32), nullable=True)
    created_at = Column(String(64), nullable=True)
    modified_at = Column(String(64), nullable=False)
    baseline_created_at = Column(String(64), nullable=False)
    authorized_by = Column(String(255), nullable=False, default="system_initial_scan")
    version = Column(Integer, nullable=False, default=1)


class BaselineAudit(Base):
    __tablename__ = "baseline_audit"

    id = Column(Integer, primary_key=True, autoincrement=True)
    path = Column(String(1024), nullable=False, index=True)
    action = Column(String(64), nullable=False)
    previous_hash = Column(String(64), nullable=True)
    new_hash = Column(String(64), nullable=True)
    authorized_by = Column(String(255), nullable=False)
    reason = Column(Text, nullable=False, default="")
    timestamp = Column(String(64), nullable=False, index=True)


class FileEvent(Base):
    __tablename__ = "events"

    event_id = Column(String(64), primary_key=True)
    event_type = Column(String(64), nullable=False, index=True)
    file_path = Column(String(1024), nullable=False, index=True)
    file_name = Column(String(512), nullable=False, index=True)
    previous_path = Column(String(1024), nullable=True)
    previous_hash = Column(String(64), nullable=True)
    current_hash = Column(String(64), nullable=True)
    file_size = Column(Integer, nullable=False, default=0)
    timestamp = Column(String(64), nullable=False, index=True)
    source = Column(String(64), nullable=False, index=True)
    verification_status = Column(String(64), nullable=False, default="CONFIRMED")
    details = Column(Text, nullable=False, default="")
    permissions_before = Column(String(32), nullable=True)
    permissions_after = Column(String(32), nullable=True)

    __table_args__ = (
        Index("ix_events_type_ts", "event_type", "timestamp"),
    )


class Configuration(Base):
    __tablename__ = "configurations"

    key = Column(String(128), primary_key=True)
    value_json = Column(Text, nullable=False)
    updated_at = Column(String(64), nullable=False)


class ScanHistory(Base):
    __tablename__ = "scan_history"

    id = Column(Integer, primary_key=True, autoincrement=True)
    scan_type = Column(String(64), nullable=False, index=True)
    status = Column(String(64), nullable=False, index=True)
    started_at = Column(String(64), nullable=False, index=True)
    finished_at = Column(String(64), nullable=False)
    files_scanned = Column(Integer, nullable=False, default=0)
    events_detected = Column(Integer, nullable=False, default=0)
    errors_count = Column(Integer, nullable=False, default=0)
    errors_json = Column(Text, nullable=False, default="[]")
    complete = Column(Boolean, nullable=False, default=True)


class SystemStatus(Base):
    __tablename__ = "system_status"

    id = Column(Integer, primary_key=True)
    monitoring_active = Column(Boolean, nullable=False, default=False)
    watchdog_healthy = Column(Boolean, nullable=False, default=False)
    reconciler_healthy = Column(Boolean, nullable=False, default=False)
    last_started_at = Column(String(64), nullable=True)
    last_stopped_at = Column(String(64), nullable=True)
    last_successful_scan_at = Column(String(64), nullable=True)
    last_scan_status = Column(String(64), nullable=True)
    last_error = Column(Text, nullable=True)
    updated_at = Column(String(64), nullable=False)
