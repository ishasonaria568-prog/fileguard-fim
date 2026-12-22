"""High-level coordinator connecting Watchdog, hashing, baseline, reconciliation, DB, and alerts."""

from __future__ import annotations

import json
import logging
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional

from core.alert_engine import AlertEngine
from core.alert_rules import load_rules
from core.baseline import BaselineManager
from core.event_processor import (
    EVENT_CREATED,
    EVENT_DELETED,
    EVENT_DIR_CREATED,
    EVENT_DIR_DELETED,
    EVENT_INFO_BASELINE,
    EVENT_INFO_RECOVERY,
    EVENT_INFO_SCAN,
    EVENT_INFO_STARTED,
    EVENT_INFO_STOPPED,
    EVENT_MODIFIED,
    EVENT_PERMISSION_CHANGED,
    EVENT_RENAMED,
    EventProcessor,
    IntegrityEvent,
)
from core.exclusions import ExclusionMatcher
from core.hasher import FileMetadata, collect_stable_file_metadata, utc_now_iso
from core.integrity import compare_with_baseline
from core.monitor import RawFilesystemEvent, RealtimeFileMonitor
from core.reconciler import ReconciliationEngine
from core.scanner import DirectoryScanner
from database.alert_models import Alert
from database.db import DatabaseManager
from database.models import (
    BaselineAudit,
    BaselineEntry,
    Configuration,
    FileEvent,
    FileInventory,
    MonitoredPath,
    ScanHistory,
    SystemStatus,
)
from services.alert_manager import AlertManager
from services.notification import NotificationService
from services.scheduler import PeriodicScheduler

logger = logging.getLogger("fileguard.monitor_service")


class MonitorService:
    """Thread-safe orchestrator for the entire FileGuard FIM monitoring engine."""

    def __init__(
        self,
        base_dir: Path,
        config_path: Path,
        config: Dict[str, object],
        db: DatabaseManager,
    ) -> None:
        self.base_dir = base_dir
        self.config_path = config_path
        self.config = config
        self.db = db
        self._state_lock = threading.RLock()

        mon_cfg = self._dict(config.get("monitoring"))
        alert_cfg = self._dict(config.get("alerts"))
        notif_cfg = self._dict(config.get("notifications"))

        internal_roots = [
            base_dir / "data",
            base_dir / "logs",
            db.db_path.parent,
        ]
        self.exclusions = ExclusionMatcher(
            excluded_patterns=self._list_str(mon_cfg.get("excluded_patterns")),
            excluded_directories=self._list_str(mon_cfg.get("excluded_directories")),
            internal_roots=internal_roots,
        )
        self.scanner = DirectoryScanner(
            exclusions=self.exclusions,
            chunk_size=int(mon_cfg.get("chunk_size_bytes", 65536)),
            stable_delay_ms=int(mon_cfg.get("stable_hash_delay_ms", 150)),
            retries=int(mon_cfg.get("stable_hash_retries", 3)),
            follow_symlinks=bool(mon_cfg.get("follow_symlinks", False)),
            max_file_size_mb=int(mon_cfg.get("max_file_size_mb", 512)),
        )
        self.event_processor = EventProcessor(
            debounce_ms=int(mon_cfg.get("event_debounce_ms", 350)),
            rename_window_ms=int(mon_cfg.get("rename_correlation_window_ms", 1500)),
        )
        self.reconciler = ReconciliationEngine(self.scanner, self.event_processor)
        self.baseline = BaselineManager()

        rules = load_rules(alert_cfg.get("rules") if isinstance(alert_cfg.get("rules"), list) else [])
        self.alert_engine = AlertEngine(
            rules=rules,
            dedup_window_seconds=int(alert_cfg.get("dedup_window_seconds", 30)),
        )
        self.notifier = NotificationService(
            dashboard_enabled=bool(notif_cfg.get("dashboard_enabled", True)),
            desktop_enabled=bool(notif_cfg.get("desktop_enabled", False)),
            sound_enabled=bool(notif_cfg.get("sound_enabled", False)),
            min_severity=str(notif_cfg.get("min_severity", "MEDIUM")),
        )
        self.alert_manager = AlertManager(db, self.alert_engine, self.notifier)

        self.realtime_monitor = RealtimeFileMonitor(
            exclusions=self.exclusions,
            event_callback=self._handle_raw_event,
        )
        self.scheduler = PeriodicScheduler(
            reconcile_callback=self.run_reconciliation_scan,
            flush_callback=self._flush_pending_deletes,
            interval_seconds=int(mon_cfg.get("reconciliation_interval_seconds", 60)),
        )

        self._load_baseline_from_db()
        self._seed_monitored_paths_from_config()

    @staticmethod
    def _dict(value: object) -> Dict[str, object]:
        return value if isinstance(value, dict) else {}

    @staticmethod
    def _list_str(value: object) -> List[str]:
        if isinstance(value, list):
            return [str(v) for v in value if isinstance(v, str)]
        return []

    def _load_baseline_from_db(self) -> None:
        entries: Dict[str, Dict[str, object]] = {}
        with self.db.session_scope() as session:
            for row in session.query(BaselineEntry).all():
                entries[row.path] = {
                    "path": row.path,
                    "name": row.name,
                    "extension": row.extension,
                    "size": row.size,
                    "sha256": row.sha256,
                    "permissions": row.permissions,
                    "created_at": row.created_at,
                    "modified_at": row.modified_at,
                    "baseline_created_at": row.baseline_created_at,
                    "authorized_by": row.authorized_by,
                    "version": row.version,
                }
        self.baseline.load(entries)

    def _seed_monitored_paths_from_config(self) -> None:
        mon_cfg = self._dict(self.config.get("monitoring"))
        configured = self._list_str(mon_cfg.get("monitored_paths"))
        if not configured:
            return
        now = utc_now_iso()
        with self.db.session_scope() as session:
            existing = {row.path for row in session.query(MonitoredPath).all()}
            for raw in configured:
                resolved = str(Path(raw).resolve(strict=False))
                if resolved not in existing:
                    session.add(
                        MonitoredPath(
                            path=resolved,
                            label=Path(resolved).name or resolved,
                            enabled=True,
                            is_critical=False,
                            recursive=True,
                            created_at=now,
                            updated_at=now,
                        )
                    )

    def get_enabled_paths(self) -> List[str]:
        with self.db.session_scope() as session:
            rows = session.query(MonitoredPath).filter(MonitoredPath.enabled.is_(True)).all()
            return [r.path for r in rows]

    def get_inventory_snapshot(self) -> Dict[str, Dict[str, object]]:
        snapshot: Dict[str, Dict[str, object]] = {}
        with self.db.session_scope() as session:
            for row in session.query(FileInventory).all():
                snapshot[row.path] = {
                    "path": row.path,
                    "name": row.name,
                    "extension": row.extension,
                    "size": row.size,
                    "sha256": row.sha256,
                    "permissions": row.permissions,
                    "inode": row.inode,
                    "baseline_status": row.baseline_status,
                }
        return snapshot

    def start(self) -> None:
        with self._state_lock:
            enabled_paths = self.get_enabled_paths()
            mon_cfg = self._dict(self.config.get("monitoring"))
            now = utc_now_iso()

            # Recovery scan if prior inventory exists; otherwise initial baseline scan
            has_existing_baseline = self.baseline.count() > 0
            watchdog_ok = False
            if bool(mon_cfg.get("enable_realtime_watchdog", True)) and enabled_paths:
                watchdog_ok = self.realtime_monitor.start(enabled_paths)

            if bool(mon_cfg.get("enable_periodic_reconciliation", True)):
                self.scheduler.start()

            self._update_system_status(
                monitoring_active=bool(watchdog_ok or self.scheduler.is_running),
                watchdog_healthy=watchdog_ok,
                reconciler_healthy=self.scheduler.is_running,
                last_started_at=now,
                last_error=self.realtime_monitor.last_error,
            )

            self._persist_event_and_alert(
                self.event_processor.build_event(
                    event_type=EVENT_INFO_STARTED,
                    file_path=str(self.base_dir),
                    source="SYSTEM",
                    details=(
                        f"Monitoring started for {len(enabled_paths)} path(s). "
                        f"Watchdog={'active' if watchdog_ok else 'inactive'}."
                    ),
                )
            )

            if enabled_paths:
                if has_existing_baseline:
                    self.run_reconciliation_scan(scan_type="RECOVERY", source="RECOVERY_SCAN")
                else:
                    self.run_initial_baseline_scan()

    def stop(self) -> None:
        with self._state_lock:
            self.scheduler.stop()
            self.realtime_monitor.stop()
            self._flush_pending_deletes()
            now = utc_now_iso()
            self._update_system_status(
                monitoring_active=False,
                watchdog_healthy=False,
                reconciler_healthy=False,
                last_stopped_at=now,
            )
            self._persist_event_and_alert(
                self.event_processor.build_event(
                    event_type=EVENT_INFO_STOPPED,
                    file_path=str(self.base_dir),
                    source="SYSTEM",
                    details="FileGuard FIM monitoring stopped gracefully.",
                )
            )

    def restart_watchers(self) -> None:
        with self._state_lock:
            enabled_paths = self.get_enabled_paths()
            mon_cfg = self._dict(self.config.get("monitoring"))
            watchdog_ok = False
            if bool(mon_cfg.get("enable_realtime_watchdog", True)) and enabled_paths:
                watchdog_ok = self.realtime_monitor.start(enabled_paths)
            else:
                self.realtime_monitor.stop()
            self.scheduler.set_interval(int(mon_cfg.get("reconciliation_interval_seconds", 60)))
            self._update_system_status(
                monitoring_active=bool(watchdog_ok or self.scheduler.is_running),
                watchdog_healthy=watchdog_ok,
                reconciler_healthy=self.scheduler.is_running,
                last_error=self.realtime_monitor.last_error,
            )

    def run_initial_baseline_scan(self) -> Dict[str, object]:
        enabled_paths = self.get_enabled_paths()
        scan_result = self.scanner.scan_targets(enabled_paths)
        audit_records = self.baseline.create_initial_baseline(scan_result.files.values())
        now = utc_now_iso()

        with self.db.session_scope() as session:
            for meta in scan_result.files.values():
                self._upsert_inventory_row(session, meta, "MATCH", now)

            for rec in audit_records:
                entry = self.baseline.get(rec.path)
                if entry and not session.query(BaselineEntry).filter_by(path=rec.path).first():
                    session.add(
                        BaselineEntry(
                            path=str(entry["path"]),
                            name=str(entry["name"]),
                            extension=str(entry["extension"]),
                            size=int(entry["size"]),  # type: ignore[arg-type]
                            sha256=str(entry["sha256"]),
                            permissions=entry.get("permissions") if isinstance(entry.get("permissions"), str) else None,
                            created_at=entry.get("created_at") if isinstance(entry.get("created_at"), str) else None,
                            modified_at=str(entry["modified_at"]),
                            baseline_created_at=str(entry["baseline_created_at"]),
                            authorized_by=str(entry["authorized_by"]),
                            version=int(entry["version"]),  # type: ignore[arg-type]
                        )
                    )
                session.add(
                    BaselineAudit(
                        path=rec.path,
                        action=rec.action,
                        previous_hash=rec.previous_hash,
                        new_hash=rec.new_hash,
                        authorized_by=rec.authorized_by,
                        reason=rec.reason,
                        timestamp=rec.timestamp,
                    )
                )

            session.add(
                ScanHistory(
                    scan_type="INITIAL_BASELINE",
                    status=scan_result.status,
                    started_at=scan_result.started_at,
                    finished_at=scan_result.finished_at,
                    files_scanned=len(scan_result.files),
                    events_detected=0,
                    errors_count=len(scan_result.errors),
                    errors_json=json.dumps([e.__dict__ for e in scan_result.errors]),
                    complete=scan_result.complete,
                )
            )

        self._update_system_status(
            last_successful_scan_at=scan_result.finished_at if scan_result.complete else None,
            last_scan_status=scan_result.status,
            last_error=scan_result.errors[0].message if scan_result.errors else None,
        )

        self._persist_event_and_alert(
            self.event_processor.build_event(
                event_type=EVENT_INFO_BASELINE,
                file_path=str(self.base_dir),
                source="SCANNER",
                details=(
                    f"Baseline created for {len(audit_records)} file(s); "
                    f"status={scan_result.status}; errors={len(scan_result.errors)}."
                ),
            )
        )
        return {
            "status": scan_result.status,
            "files_scanned": len(scan_result.files),
            "baseline_added": len(audit_records),
            "errors_count": len(scan_result.errors),
            "complete": scan_result.complete,
        }

    def run_reconciliation_scan(
        self,
        scan_type: str = "RECONCILIATION",
        source: str = "RECONCILIATION",
    ) -> Dict[str, object]:
        enabled_paths = self.get_enabled_paths()
        if not enabled_paths:
            return {"status": "SKIPPED", "reason": "No enabled monitored paths.", "files_scanned": 0, "events_detected": 0}

        inventory_snapshot = self.get_inventory_snapshot()
        outcome = self.reconciler.reconcile(enabled_paths, inventory_snapshot, source=source)
        if outcome is None:
            return {"status": "BUSY", "reason": "Another scan is already running."}

        now = utc_now_iso()
        with self.db.session_scope() as session:
            for meta in outcome.updated_inventory.values():
                check = compare_with_baseline(self.baseline.get(meta.path), meta, meta.path)
                self._upsert_inventory_row(session, meta, check.status, now)

            for deleted_path in outcome.deleted_paths:
                existing = session.query(FileInventory).filter_by(path=deleted_path).first()
                if existing is not None:
                    session.delete(existing)

            session.add(
                ScanHistory(
                    scan_type=scan_type,
                    status=outcome.scan_result.status,
                    started_at=outcome.scan_result.started_at,
                    finished_at=outcome.scan_result.finished_at,
                    files_scanned=len(outcome.updated_inventory),
                    events_detected=len(outcome.events),
                    errors_count=len(outcome.scan_result.errors),
                    errors_json=json.dumps([e.__dict__ for e in outcome.scan_result.errors]),
                    complete=outcome.scan_result.complete,
                )
            )

        for ev in outcome.events:
            self._persist_event_and_alert(ev)

        self._update_system_status(
            last_successful_scan_at=outcome.scan_result.finished_at if outcome.scan_result.complete else None,
            last_scan_status=outcome.scan_result.status,
            last_error=outcome.scan_result.errors[0].message if outcome.scan_result.errors else None,
        )

        lifecycle_event = EVENT_INFO_RECOVERY if scan_type == "RECOVERY" else EVENT_INFO_SCAN
        self._persist_event_and_alert(
            self.event_processor.build_event(
                event_type=lifecycle_event,
                file_path=str(self.base_dir),
                source=source,
                details=(
                    f"{scan_type} finished: status={outcome.scan_result.status}, "
                    f"files={len(outcome.updated_inventory)}, changes={len(outcome.events)}, "
                    f"errors={len(outcome.scan_result.errors)}."
                ),
            )
        )
        return {
            "status": outcome.scan_result.status,
            "files_scanned": len(outcome.updated_inventory),
            "events_detected": len(outcome.events),
            "errors_count": len(outcome.scan_result.errors),
            "complete": outcome.scan_result.complete,
        }

    def authorize_baseline_update(
        self,
        target_path: str,
        authorized_by: str = "local_admin",
        reason: str = "User authorized baseline update",
    ) -> Dict[str, object]:
        path = Path(target_path).resolve(strict=False)
        if not path.exists() or not path.is_file():
            raise FileNotFoundError(f"File does not exist for baseline authorization: {path}")

        meta = collect_stable_file_metadata(
            path,
            chunk_size=self.scanner.chunk_size,
            stable_delay_ms=self.scanner.stable_delay_ms,
            retries=self.scanner.retries,
            follow_symlinks=self.scanner.follow_symlinks,
            max_file_size_bytes=self.scanner.max_file_size_bytes,
        )
        record = self.baseline.authorize_update(meta, authorized_by=authorized_by, reason=reason)
        now = utc_now_iso()
        with self.db.session_scope() as session:
            row = session.query(BaselineEntry).filter_by(path=meta.path).first()
            if row is None:
                session.add(
                    BaselineEntry(
                        path=meta.path,
                        name=meta.name,
                        extension=meta.extension,
                        size=meta.size,
                        sha256=meta.sha256,
                        permissions=meta.permissions,
                        created_at=meta.created_at,
                        modified_at=meta.modified_at,
                        baseline_created_at=now,
                        authorized_by=record.authorized_by,
                        version=1,
                    )
                )
            else:
                row.size = meta.size
                row.sha256 = meta.sha256
                row.permissions = meta.permissions
                row.modified_at = meta.modified_at
                row.baseline_created_at = now
                row.authorized_by = record.authorized_by
                row.version = (row.version or 0) + 1

            session.add(
                BaselineAudit(
                    path=record.path,
                    action=record.action,
                    previous_hash=record.previous_hash,
                    new_hash=record.new_hash,
                    authorized_by=record.authorized_by,
                    reason=record.reason,
                    timestamp=record.timestamp,
                )
            )
            self._upsert_inventory_row(session, meta, "MATCH", now)

        return {"path": meta.path, "sha256": meta.sha256, "authorized_by": record.authorized_by}

    def prune_old_records(self, retention_days: int) -> int:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=max(1, int(retention_days)))).isoformat()
        with self.db.session_scope() as session:
            removed_alerts = session.query(Alert).filter(Alert.timestamp < cutoff, Alert.resolved.is_(True)).delete(synchronize_session=False)
            removed_events = session.query(FileEvent).filter(FileEvent.timestamp < cutoff).delete(synchronize_session=False)
            return int(removed_alerts + removed_events)

    def save_config(self, updated_config: Dict[str, object]) -> None:
        self.config = updated_config
        self.config_path.write_text(json.dumps(updated_config, indent=2), encoding="utf-8")

        mon_cfg = self._dict(updated_config.get("monitoring"))
        alert_cfg = self._dict(updated_config.get("alerts"))
        notif_cfg = self._dict(updated_config.get("notifications"))

        self.exclusions.update(
            excluded_patterns=self._list_str(mon_cfg.get("excluded_patterns")),
            excluded_directories=self._list_str(mon_cfg.get("excluded_directories")),
        )
        raw_rules = alert_cfg.get("rules") if isinstance(alert_cfg.get("rules"), list) else []
        self.alert_engine.update_rules(
            load_rules(raw_rules),
            dedup_window_seconds=int(alert_cfg.get("dedup_window_seconds", 30)),
        )
        self.notifier.update(
            dashboard_enabled=bool(notif_cfg.get("dashboard_enabled", True)),
            desktop_enabled=bool(notif_cfg.get("desktop_enabled", False)),
            sound_enabled=bool(notif_cfg.get("sound_enabled", False)),
            min_severity=str(notif_cfg.get("min_severity", "MEDIUM")),
        )
        with self.db.session_scope() as session:
            now = utc_now_iso()
            row = session.get(Configuration, "main_config")
            if row is None:
                session.add(Configuration(key="main_config", value_json=json.dumps(updated_config), updated_at=now))
            else:
                row.value_json = json.dumps(updated_config)
                row.updated_at = now

    def _is_within_monitored(self, path_str: str) -> bool:
        candidate = Path(path_str).resolve(strict=False)
        for root_str in self.get_enabled_paths():
            root = Path(root_str).resolve(strict=False)
            if candidate == root:
                return True
            try:
                candidate.relative_to(root)
                return True
            except ValueError:
                continue
        return False

    def _handle_raw_event(self, raw: RawFilesystemEvent) -> None:
        if not self._is_within_monitored(raw.src_path) and not (raw.dest_path and self._is_within_monitored(raw.dest_path)):
            return

        if raw.is_directory:
            if raw.action == "created":
                ev = self.event_processor.build_event(EVENT_DIR_CREATED, raw.src_path, source="WATCHDOG", details="Directory created.")
                self._persist_event_and_alert(ev)
            elif raw.action == "deleted":
                ev = self.event_processor.build_event(EVENT_DIR_DELETED, raw.src_path, source="WATCHDOG", details="Directory deleted.")
                self._persist_event_and_alert(ev)
            return

        if raw.action == "moved" and raw.dest_path:
            if self.exclusions.is_excluded(raw.dest_path):
                self._handle_file_delete(raw.src_path)
                return
            try:
                meta = collect_stable_file_metadata(
                    raw.dest_path,
                    chunk_size=self.scanner.chunk_size,
                    stable_delay_ms=self.scanner.stable_delay_ms,
                    retries=self.scanner.retries,
                    follow_symlinks=self.scanner.follow_symlinks,
                    max_file_size_bytes=self.scanner.max_file_size_bytes,
                )
            except Exception as exc:
                logger.warning("Could not hash moved destination %s: %s", raw.dest_path, exc)
                return

            prev_row = self._get_inventory_row(raw.src_path)
            prev_hash = prev_row.get("sha256") if prev_row else None
            self._delete_inventory_row(raw.src_path)
            check = compare_with_baseline(self.baseline.get(meta.path), meta, meta.path)
            self._save_inventory_meta(meta, check.status)

            ev = self.event_processor.build_event(
                event_type=EVENT_RENAMED,
                file_path=meta.path,
                previous_path=raw.src_path,
                previous_hash=str(prev_hash) if prev_hash else None,
                current_hash=meta.sha256,
                file_size=meta.size,
                source="WATCHDOG",
                details=f"Renamed/moved from {raw.src_path}.",
                permissions_after=meta.permissions,
            )
            self._persist_event_and_alert(ev)
            return

        if raw.action == "deleted":
            self._handle_file_delete(raw.src_path)
            return

        if raw.action in ("created", "modified"):
            self._handle_file_upsert(raw.src_path, raw.action)

    def _handle_file_delete(self, file_path: str) -> None:
        prev = self._get_inventory_row(file_path)
        prev_hash = str(prev["sha256"]) if prev and prev.get("sha256") else None
        prev_size = int(prev.get("size") or 0) if prev else 0
        prev_inode = int(prev["inode"]) if prev and prev.get("inode") is not None else None
        self._delete_inventory_row(file_path)
        self.event_processor.record_pending_delete(
            file_path=file_path,
            previous_hash=prev_hash,
            file_size=prev_size,
            inode=prev_inode,
            source="WATCHDOG",
        )

    def _handle_file_upsert(self, file_path: str, action: str) -> None:
        if self.exclusions.is_excluded(file_path):
            return
        try:
            meta = collect_stable_file_metadata(
                file_path,
                chunk_size=self.scanner.chunk_size,
                stable_delay_ms=self.scanner.stable_delay_ms,
                retries=self.scanner.retries,
                follow_symlinks=self.scanner.follow_symlinks,
                max_file_size_bytes=self.scanner.max_file_size_bytes,
            )
        except FileNotFoundError:
            return
        except (PermissionError, ValueError, OSError, RuntimeError) as exc:
            logger.warning("Failed hashing %s during %s: %s", file_path, action, exc)
            return

        if action == "created":
            renamed = self.event_processor.try_correlate_rename(
                new_path=meta.path,
                new_hash=meta.sha256,
                new_size=meta.size,
                new_inode=meta.inode,
                source="WATCHDOG",
            )
            if renamed is not None:
                check = compare_with_baseline(self.baseline.get(meta.path), meta, meta.path)
                self._save_inventory_meta(meta, check.status)
                self._persist_event_and_alert(renamed)
                return

        prev = self._get_inventory_row(meta.path)
        prev_hash = str(prev["sha256"]) if prev and prev.get("sha256") else None
        prev_perms = str(prev["permissions"]) if prev and prev.get("permissions") else None

        check = compare_with_baseline(self.baseline.get(meta.path), meta, meta.path)
        self._save_inventory_meta(meta, check.status)

        if prev is None:
            event_type = EVENT_CREATED
            details = "New file created inside monitored path."
        elif prev_hash and meta.sha256 != prev_hash:
            event_type = EVENT_MODIFIED
            details = "SHA-256 content hash changed."
        elif prev_perms and meta.permissions and prev_perms != meta.permissions:
            event_type = EVENT_PERMISSION_CHANGED
            details = f"Permissions changed from {prev_perms} to {meta.permissions}."
        else:
            return

        if self.event_processor.is_duplicate(event_type, meta.path, meta.sha256):
            return

        ev = self.event_processor.build_event(
            event_type=event_type,
            file_path=meta.path,
            previous_hash=prev_hash,
            current_hash=meta.sha256,
            file_size=meta.size,
            source="WATCHDOG",
            details=details,
            permissions_before=prev_perms,
            permissions_after=meta.permissions,
        )
        self._persist_event_and_alert(ev)

    def _flush_pending_deletes(self) -> None:
        for ev in self.event_processor.flush_expired_deletes():
            self._persist_event_and_alert(ev)

    def _persist_event_and_alert(self, ev: IntegrityEvent) -> None:
        with self.db.session_scope() as session:
            session.add(
                FileEvent(
                    event_id=ev.event_id,
                    event_type=ev.event_type,
                    file_path=ev.file_path,
                    file_name=ev.file_name,
                    previous_path=ev.previous_path,
                    previous_hash=ev.previous_hash,
                    current_hash=ev.current_hash,
                    file_size=ev.file_size,
                    timestamp=ev.timestamp,
                    source=ev.source,
                    verification_status=ev.verification_status,
                    details=ev.details,
                    permissions_before=ev.permissions_before,
                    permissions_after=ev.permissions_after,
                )
            )
        self.alert_manager.handle_event(ev)

    def _get_inventory_row(self, file_path: str) -> Optional[Dict[str, object]]:
        with self.db.session_scope() as session:
            row = session.query(FileInventory).filter_by(path=file_path).first()
            if row is None:
                return None
            return {
                "path": row.path,
                "sha256": row.sha256,
                "size": row.size,
                "permissions": row.permissions,
                "inode": row.inode,
            }

    def _delete_inventory_row(self, file_path: str) -> None:
        with self.db.session_scope() as session:
            row = session.query(FileInventory).filter_by(path=file_path).first()
            if row is not None:
                session.delete(row)

    def _save_inventory_meta(self, meta: FileMetadata, baseline_status: str) -> None:
        with self.db.session_scope() as session:
            self._upsert_inventory_row(session, meta, baseline_status, utc_now_iso())

    @staticmethod
    def _upsert_inventory_row(session: object, meta: FileMetadata, baseline_status: str, scanned_at: str) -> None:
        row = session.query(FileInventory).filter_by(path=meta.path).first()  # type: ignore[attr-defined]
        if row is None:
            session.add(  # type: ignore[attr-defined]
                FileInventory(
                    path=meta.path,
                    name=meta.name,
                    extension=meta.extension,
                    size=meta.size,
                    sha256=meta.sha256,
                    permissions=meta.permissions,
                    inode=meta.inode,
                    baseline_status=baseline_status,
                    created_at=meta.created_at,
                    modified_at=meta.modified_at,
                    last_scanned_at=scanned_at,
                )
            )
        else:
            row.name = meta.name
            row.extension = meta.extension
            row.size = meta.size
            row.sha256 = meta.sha256
            row.permissions = meta.permissions
            row.inode = meta.inode
            row.baseline_status = baseline_status
            row.modified_at = meta.modified_at
            row.last_scanned_at = scanned_at

    def _update_system_status(
        self,
        monitoring_active: Optional[bool] = None,
        watchdog_healthy: Optional[bool] = None,
        reconciler_healthy: Optional[bool] = None,
        last_started_at: Optional[str] = None,
        last_stopped_at: Optional[str] = None,
        last_successful_scan_at: Optional[str] = None,
        last_scan_status: Optional[str] = None,
        last_error: Optional[str] = None,
    ) -> None:
        now = utc_now_iso()
        with self.db.session_scope() as session:
            status = session.get(SystemStatus, 1)
            if status is None:
                status = SystemStatus(id=1, updated_at=now)
                session.add(status)
            if monitoring_active is not None:
                status.monitoring_active = monitoring_active
            if watchdog_healthy is not None:
                status.watchdog_healthy = watchdog_healthy
            if reconciler_healthy is not None:
                status.reconciler_healthy = reconciler_healthy
            if last_started_at is not None:
                status.last_started_at = last_started_at
            if last_stopped_at is not None:
                status.last_stopped_at = last_stopped_at
            if last_successful_scan_at is not None:
                status.last_successful_scan_at = last_successful_scan_at
            if last_scan_status is not None:
                status.last_scan_status = last_scan_status
            if last_error is not None:
                status.last_error = last_error
            status.updated_at = now
