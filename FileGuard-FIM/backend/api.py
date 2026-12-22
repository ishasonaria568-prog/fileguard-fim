"""REST API blueprint for FileGuard FIM."""

from __future__ import annotations

from copy import deepcopy
from typing import Dict, List

from flask import Blueprint, jsonify, request
from sqlalchemy import asc, desc, func, or_

from backend.security import validate_interval, validate_monitored_path, validate_severity
from core.hasher import utc_now_iso
from database.alert_models import Alert, AlertHistory
from database.models import (
    BaselineAudit,
    BaselineEntry,
    FileEvent,
    FileInventory,
    MonitoredPath,
    ScanHistory,
    SystemStatus,
)
from services.startup import AppContext


def create_api_blueprint(context: AppContext) -> Blueprint:
    bp = Blueprint("api", __name__)
    service = context.monitor_service
    db = context.db

    @bp.get("/health")
    def health():
        with db.session_scope() as session:
            status = session.get(SystemStatus, 1)
            latest_scan = session.query(ScanHistory).order_by(desc(ScanHistory.id)).first()
            return jsonify(
                {
                    "status": "ok",
                    "monitoring_active": bool(service.realtime_monitor.is_running or service.scheduler.is_running),
                    "watchdog_healthy": service.realtime_monitor.is_running,
                    "reconciler_healthy": service.scheduler.is_running,
                    "reconciler_running_now": service.reconciler.is_running,
                    "active_watch_paths": service.realtime_monitor.active_paths,
                    "failed_watch_paths": service.realtime_monitor.failed_paths,
                    "last_successful_scan_at": status.last_successful_scan_at if status else None,
                    "last_scan_status": latest_scan.status if latest_scan else None,
                    "last_error": service.realtime_monitor.last_error or service.scheduler.last_error or (status.last_error if status else None),
                }
            )

    @bp.get("/dashboard")
    def dashboard_stats():
        with db.session_scope() as session:
            total_files = session.query(func.count(FileInventory.id)).scalar() or 0
            total_baselines = session.query(func.count(BaselineEntry.id)).scalar() or 0
            total_events = session.query(func.count(FileEvent.event_id)).scalar() or 0
            created = session.query(func.count(FileEvent.event_id)).filter(FileEvent.event_type == "CREATED").scalar() or 0
            modified = session.query(func.count(FileEvent.event_id)).filter(FileEvent.event_type == "MODIFIED").scalar() or 0
            deleted = session.query(func.count(FileEvent.event_id)).filter(FileEvent.event_type == "DELETED").scalar() or 0
            renamed = session.query(func.count(FileEvent.event_id)).filter(FileEvent.event_type == "RENAMED").scalar() or 0
            open_alerts = session.query(func.count(Alert.alert_id)).filter(Alert.resolved.is_(False), Alert.severity != "INFO").scalar() or 0
            critical_alerts = session.query(func.count(Alert.alert_id)).filter(Alert.resolved.is_(False), Alert.severity == "CRITICAL").scalar() or 0

            sev_rows = (
                session.query(Alert.severity, func.count(Alert.alert_id))
                .group_by(Alert.severity)
                .all()
            )
            severity_breakdown = {row[0]: row[1] for row in sev_rows}

            recent_events = (
                session.query(FileEvent)
                .order_by(desc(FileEvent.timestamp))
                .limit(12)
                .all()
            )
            latest_scans = (
                session.query(ScanHistory)
                .order_by(desc(ScanHistory.id))
                .limit(5)
                .all()
            )
            status = session.get(SystemStatus, 1)

            return jsonify(
                {
                    "summary": {
                        "total_files": total_files,
                        "total_baselines": total_baselines,
                        "total_events": total_events,
                        "created_files": created,
                        "modified_files": modified,
                        "deleted_files": deleted,
                        "renamed_files": renamed,
                        "open_alerts": open_alerts,
                        "critical_alerts": critical_alerts,
                    },
                    "severity_breakdown": severity_breakdown,
                    "status": {
                        "monitoring_active": bool(service.realtime_monitor.is_running or service.scheduler.is_running),
                        "watchdog_healthy": service.realtime_monitor.is_running,
                        "reconciler_healthy": service.scheduler.is_running,
                        "last_successful_scan_at": status.last_successful_scan_at if status else None,
                        "last_scan_status": status.last_scan_status if status else None,
                        "last_error": service.realtime_monitor.last_error or (status.last_error if status else None),
                    },
                    "recent_events": [_serialize_event(ev) for ev in recent_events],
                    "recent_scans": [_serialize_scan(sc) for sc in latest_scans],
                }
            )

    @bp.get("/inventory")
    def list_inventory():
        search = (request.args.get("search") or "").strip()
        status_filter = (request.args.get("status") or "").strip().upper()
        sort_by = request.args.get("sort_by", "name")
        sort_dir = request.args.get("sort_dir", "asc").lower()
        page = max(1, int(request.args.get("page", 1)))
        page_size = min(200, max(5, int(request.args.get("page_size", 25))))

        sort_map = {
            "name": FileInventory.name,
            "path": FileInventory.path,
            "extension": FileInventory.extension,
            "size": FileInventory.size,
            "baseline_status": FileInventory.baseline_status,
            "modified_at": FileInventory.modified_at,
            "last_scanned_at": FileInventory.last_scanned_at,
        }
        col = sort_map.get(sort_by, FileInventory.name)
        order = desc(col) if sort_dir == "desc" else asc(col)

        with db.session_scope() as session:
            query = session.query(FileInventory)
            if search:
                pattern = f"%{search}%"
                query = query.filter(or_(FileInventory.name.ilike(pattern), FileInventory.path.ilike(pattern), FileInventory.sha256.ilike(pattern)))
            if status_filter and status_filter != "ALL":
                query = query.filter(FileInventory.baseline_status == status_filter)

            total = query.count()
            rows = query.order_by(order).offset((page - 1) * page_size).limit(page_size).all()
            return jsonify(
                {
                    "items": [
                        {
                            "id": r.id,
                            "name": r.name,
                            "path": r.path,
                            "extension": r.extension,
                            "size": r.size,
                            "sha256": r.sha256,
                            "permissions": r.permissions,
                            "baseline_status": r.baseline_status,
                            "created_at": r.created_at,
                            "modified_at": r.modified_at,
                            "last_scanned_at": r.last_scanned_at,
                        }
                        for r in rows
                    ],
                    "total": total,
                    "page": page,
                    "page_size": page_size,
                }
            )

    @bp.post("/baseline/authorize")
    def authorize_baseline():
        payload = request.get_json(silent=True) or {}
        target_path = str(payload.get("path") or "").strip()
        authorized_by = str(payload.get("authorized_by") or "local_admin").strip()
        reason = str(payload.get("reason") or "Authorized from dashboard").strip()
        if not target_path:
            return jsonify({"error": "path is required."}), 400
        try:
            result = service.authorize_baseline_update(target_path, authorized_by=authorized_by, reason=reason)
            return jsonify({"ok": True, "baseline": result})
        except FileNotFoundError as exc:
            return jsonify({"error": str(exc)}), 404
        except Exception as exc:
            return jsonify({"error": str(exc)}), 400

    @bp.get("/baseline/audit")
    def baseline_audit():
        with db.session_scope() as session:
            rows = session.query(BaselineAudit).order_by(desc(BaselineAudit.id)).limit(100).all()
            return jsonify(
                {
                    "items": [
                        {
                            "id": r.id,
                            "path": r.path,
                            "action": r.action,
                            "previous_hash": r.previous_hash,
                            "new_hash": r.new_hash,
                            "authorized_by": r.authorized_by,
                            "reason": r.reason,
                            "timestamp": r.timestamp,
                        }
                        for r in rows
                    ]
                }
            )

    @bp.get("/events")
    def list_events():
        search = (request.args.get("search") or "").strip()
        event_type = (request.args.get("event_type") or "").strip().upper()
        source = (request.args.get("source") or "").strip().upper()
        page = max(1, int(request.args.get("page", 1)))
        page_size = min(200, max(5, int(request.args.get("page_size", 50))))

        with db.session_scope() as session:
            query = session.query(FileEvent)
            if search:
                pattern = f"%{search}%"
                query = query.filter(or_(FileEvent.file_name.ilike(pattern), FileEvent.file_path.ilike(pattern), FileEvent.event_id.ilike(pattern)))
            if event_type and event_type != "ALL":
                query = query.filter(FileEvent.event_type == event_type)
            if source and source != "ALL":
                query = query.filter(FileEvent.source == source)

            total = query.count()
            rows = query.order_by(desc(FileEvent.timestamp)).offset((page - 1) * page_size).limit(page_size).all()
            return jsonify({"items": [_serialize_event(ev) for ev in rows], "total": total, "page": page, "page_size": page_size})

    @bp.get("/alerts")
    def list_alerts():
        search = (request.args.get("search") or "").strip()
        severity = (request.args.get("severity") or "").strip().upper()
        status_filter = (request.args.get("status") or "").strip().upper()
        page = max(1, int(request.args.get("page", 1)))
        page_size = min(200, max(5, int(request.args.get("page_size", 50))))

        with db.session_scope() as session:
            query = session.query(Alert)
            if search:
                pattern = f"%{search}%"
                query = query.filter(or_(Alert.title.ilike(pattern), Alert.file_path.ilike(pattern), Alert.alert_id.ilike(pattern)))
            if severity and severity != "ALL":
                query = query.filter(Alert.severity == severity)
            if status_filter == "OPEN":
                query = query.filter(Alert.resolved.is_(False))
            elif status_filter == "ACKNOWLEDGED":
                query = query.filter(Alert.acknowledged.is_(True), Alert.resolved.is_(False))
            elif status_filter == "RESOLVED":
                query = query.filter(Alert.resolved.is_(True))

            total = query.count()
            rows = query.order_by(desc(Alert.timestamp)).offset((page - 1) * page_size).limit(page_size).all()
            items = []
            for row in rows:
                ev = session.get(FileEvent, row.event_id)
                hist = session.query(AlertHistory).filter_by(alert_id=row.alert_id).order_by(asc(AlertHistory.id)).all()
                items.append(
                    {
                        "alert_id": row.alert_id,
                        "event_id": row.event_id,
                        "rule_id": row.rule_id,
                        "severity": row.severity,
                        "title": row.title,
                        "description": row.description,
                        "file_path": row.file_path,
                        "timestamp": row.timestamp,
                        "acknowledged": row.acknowledged,
                        "acknowledged_at": row.acknowledged_at,
                        "acknowledged_by": row.acknowledged_by,
                        "resolved": row.resolved,
                        "resolved_at": row.resolved_at,
                        "resolved_by": row.resolved_by,
                        "notification_suppressed": row.notification_suppressed,
                        "event": _serialize_event(ev) if ev else None,
                        "history": [
                            {"action": h.action, "actor": h.actor, "note": h.note, "timestamp": h.timestamp}
                            for h in hist
                        ],
                    }
                )
            return jsonify({"items": items, "total": total, "page": page, "page_size": page_size})

    @bp.post("/alerts/<alert_id>/acknowledge")
    def ack_alert(alert_id: str):
        payload = request.get_json(silent=True) or {}
        actor = str(payload.get("actor") or "local_admin")[:120]
        note = str(payload.get("note") or "")[:500]
        if not service.alert_manager.acknowledge(alert_id, actor=actor, note=note):
            return jsonify({"error": "Alert not found."}), 404
        return jsonify({"ok": True})

    @bp.post("/alerts/<alert_id>/resolve")
    def resolve_alert(alert_id: str):
        payload = request.get_json(silent=True) or {}
        actor = str(payload.get("actor") or "local_admin")[:120]
        note = str(payload.get("note") or "")[:500]
        if not service.alert_manager.resolve(alert_id, actor=actor, note=note):
            return jsonify({"error": "Alert not found."}), 404
        return jsonify({"ok": True})

    @bp.post("/scan")
    def trigger_scan():
        result = service.run_reconciliation_scan(scan_type="MANUAL_RECONCILIATION", source="MANUAL_SCAN")
        return jsonify(result)

    @bp.post("/backup")
    def create_backup():
        dest = db.create_backup()
        return jsonify({"ok": True, "backup_path": str(dest)})

    @bp.get("/paths")
    def list_paths():
        with db.session_scope() as session:
            rows = session.query(MonitoredPath).order_by(asc(MonitoredPath.id)).all()
            return jsonify(
                {
                    "items": [
                        {
                            "id": r.id,
                            "path": r.path,
                            "label": r.label,
                            "enabled": r.enabled,
                            "is_critical": r.is_critical,
                            "recursive": r.recursive,
                            "created_at": r.created_at,
                            "updated_at": r.updated_at,
                        }
                        for r in rows
                    ]
                }
            )

    @bp.post("/paths")
    def add_path():
        payload = request.get_json(silent=True) or {}
        ok, validated = validate_monitored_path(str(payload.get("path") or ""), context.base_dir)
        if not ok:
            return jsonify({"error": validated}), 400
        label = str(payload.get("label") or "").strip()[:120] or validated
        is_critical = bool(payload.get("is_critical", False))
        now = utc_now_iso()
        with db.session_scope() as session:
            if session.query(MonitoredPath).filter_by(path=validated).first():
                return jsonify({"error": "Path is already monitored."}), 409
            row = MonitoredPath(
                path=validated,
                label=label,
                enabled=True,
                is_critical=is_critical,
                recursive=True,
                created_at=now,
                updated_at=now,
            )
            session.add(row)
            session.flush()
            new_id = row.id
        service.restart_watchers()
        service.run_initial_baseline_scan()
        return jsonify({"ok": True, "id": new_id, "path": validated}), 201

    @bp.patch("/paths/<int:path_id>")
    def update_path(path_id: int):
        payload = request.get_json(silent=True) or {}
        with db.session_scope() as session:
            row = session.get(MonitoredPath, path_id)
            if row is None:
                return jsonify({"error": "Monitored path not found."}), 404
            if "enabled" in payload:
                row.enabled = bool(payload["enabled"])
            if "is_critical" in payload:
                row.is_critical = bool(payload["is_critical"])
            if "label" in payload and isinstance(payload["label"], str):
                row.label = payload["label"].strip()[:120] or row.path
            row.updated_at = utc_now_iso()
        service.restart_watchers()
        return jsonify({"ok": True})

    @bp.delete("/paths/<int:path_id>")
    def delete_path(path_id: int):
        with db.session_scope() as session:
            row = session.get(MonitoredPath, path_id)
            if row is None:
                return jsonify({"error": "Monitored path not found."}), 404
            session.delete(row)
        service.restart_watchers()
        return jsonify({"ok": True})

    @bp.get("/settings")
    def get_settings():
        return jsonify(service.config)

    @bp.put("/settings")
    def update_settings():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return jsonify({"error": "JSON object payload required."}), 400

        updated = deepcopy(service.config)
        if isinstance(payload.get("monitoring"), dict):
            mon_in = payload["monitoring"]
            mon_out = dict(updated.get("monitoring") or {})  # type: ignore[arg-type]
            if "reconciliation_interval_seconds" in mon_in:
                ok, interval = validate_interval(mon_in["reconciliation_interval_seconds"], 10, 86400)
                if not ok:
                    return jsonify({"error": "reconciliation_interval_seconds must be between 10 and 86400."}), 400
                mon_out["reconciliation_interval_seconds"] = interval
            if isinstance(mon_in.get("excluded_patterns"), list):
                mon_out["excluded_patterns"] = [str(x).strip() for x in mon_in["excluded_patterns"] if str(x).strip()]
            if isinstance(mon_in.get("excluded_directories"), list):
                mon_out["excluded_directories"] = [str(x).strip() for x in mon_in["excluded_directories"] if str(x).strip()]
            updated["monitoring"] = mon_out

        if isinstance(payload.get("notifications"), dict):
            notif_in = payload["notifications"]
            notif_out = dict(updated.get("notifications") or {})  # type: ignore[arg-type]
            for key in ("dashboard_enabled", "desktop_enabled", "sound_enabled"):
                if key in notif_in:
                    notif_out[key] = bool(notif_in[key])
            if "min_severity" in notif_in:
                if not validate_severity(notif_in["min_severity"]):
                    return jsonify({"error": "Invalid notification min_severity."}), 400
                notif_out["min_severity"] = str(notif_in["min_severity"]).upper()
            updated["notifications"] = notif_out

        if isinstance(payload.get("app"), dict) and "retention_days" in payload["app"]:
            ok, days = validate_interval(payload["app"]["retention_days"], 1, 3650)
            if not ok:
                return jsonify({"error": "retention_days must be between 1 and 3650."}), 400
            app_out = dict(updated.get("app") or {})  # type: ignore[arg-type]
            app_out["retention_days"] = days
            updated["app"] = app_out

        if isinstance(payload.get("alerts"), dict):
            alert_in = payload["alerts"]
            alert_out = dict(updated.get("alerts") or {})  # type: ignore[arg-type]
            if "dedup_window_seconds" in alert_in:
                ok, sec = validate_interval(alert_in["dedup_window_seconds"], 0, 3600)
                if not ok:
                    return jsonify({"error": "dedup_window_seconds must be between 0 and 3600."}), 400
                alert_out["dedup_window_seconds"] = sec
            if isinstance(alert_in.get("rules"), list):
                valid_rules: List[Dict[str, object]] = []
                for rule in alert_in["rules"]:
                    if isinstance(rule, dict) and validate_severity(rule.get("severity", "MEDIUM")):
                        valid_rules.append(rule)
                alert_out["rules"] = valid_rules
            updated["alerts"] = alert_out

        service.save_config(updated)
        service.restart_watchers()
        return jsonify({"ok": True, "config": updated})

    return bp


def _serialize_event(ev: FileEvent) -> Dict[str, object]:
    return {
        "event_id": ev.event_id,
        "event_type": ev.event_type,
        "file_path": ev.file_path,
        "file_name": ev.file_name,
        "previous_path": ev.previous_path,
        "previous_hash": ev.previous_hash,
        "current_hash": ev.current_hash,
        "file_size": ev.file_size,
        "timestamp": ev.timestamp,
        "source": ev.source,
        "verification_status": ev.verification_status,
        "details": ev.details,
        "permissions_before": ev.permissions_before,
        "permissions_after": ev.permissions_after,
    }


def _serialize_scan(sc: ScanHistory) -> Dict[str, object]:
    return {
        "id": sc.id,
        "scan_type": sc.scan_type,
        "status": sc.status,
        "started_at": sc.started_at,
        "finished_at": sc.finished_at,
        "files_scanned": sc.files_scanned,
        "events_detected": sc.events_detected,
        "errors_count": sc.errors_count,
        "complete": sc.complete,
    }
