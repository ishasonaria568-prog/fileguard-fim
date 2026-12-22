export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';

export interface DashboardResponse {
  summary: {
    total_files: number;
    total_baselines: number;
    total_events: number;
    created_files: number;
    modified_files: number;
    deleted_files: number;
    renamed_files: number;
    open_alerts: number;
    critical_alerts: number;
  };
  severity_breakdown: Record<string, number>;
  event_type_breakdown: Record<string, number>;
  status: {
    monitoring_active: boolean;
    watchdog_healthy: boolean;
    reconciler_healthy: boolean;
    scan_in_flight: boolean;
    last_successful_scan_at: string | null;
    last_scan_status: string | null;
    last_error: string | null;
    sandbox_dir: string;
  };
  recent_events: FimEvent[];
  recent_scans: ScanRecord[];
  package_available: boolean;
}

export interface InventoryItem {
  id: number;
  name: string;
  path: string;
  extension: string;
  size: number;
  sha256: string;
  permissions: string | null;
  baseline_status: string;
  baseline_sha256: string | null;
  baseline_authorized_by: string | null;
  baseline_version: number | null;
  created_at: string | null;
  modified_at: string;
  last_scanned_at: string;
}

export interface FimEvent {
  event_id: string;
  event_type: string;
  file_path: string;
  file_name: string;
  previous_path: string | null;
  previous_hash: string | null;
  current_hash: string | null;
  file_size: number;
  timestamp: string;
  source: string;
  verification_status: string;
  details: string;
  permissions_before: string | null;
  permissions_after: string | null;
}

export interface AlertHistoryEntry {
  action: string;
  actor: string;
  note: string;
  timestamp: string;
}

export interface FimAlert {
  alert_id: string;
  event_id: string;
  rule_id: string;
  severity: Severity;
  title: string;
  description: string;
  file_path: string;
  timestamp: string;
  acknowledged: boolean;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  resolved: boolean;
  resolved_at: string | null;
  resolved_by: string | null;
  notification_suppressed: boolean;
  event: FimEvent | null;
  history: AlertHistoryEntry[];
}

export interface ScanRecord {
  id: number;
  scan_type: string;
  status: string;
  started_at: string;
  finished_at: string;
  files_scanned: number;
  events_detected: number;
  errors_count: number;
  complete: boolean;
}

export interface MonitoredPath {
  id: number;
  path: string;
  label: string;
  enabled: boolean;
  is_critical: boolean;
  recursive: boolean;
  created_at: string;
  updated_at: string;
}

export interface AlertRule {
  id: string;
  name: string;
  enabled: boolean;
  event_types: string[];
  path_patterns: string[];
  severity: Severity;
  description: string;
}

export interface FileGuardConfig {
  app: {
    name: string;
    version: string;
    retention_days: number;
  };
  monitoring: {
    excluded_patterns: string[];
    excluded_directories: string[];
    follow_symlinks: boolean;
    chunk_size_bytes: number;
    stable_hash_delay_ms: number;
    stable_hash_retries: number;
    event_debounce_ms: number;
    rename_correlation_window_ms: number;
    max_file_size_mb: number;
    reconciliation_interval_seconds: number;
    enable_realtime_watcher: boolean;
    enable_periodic_reconciliation: boolean;
  };
  alerts: {
    dedup_window_seconds: number;
    rules: AlertRule[];
  };
  notifications: {
    dashboard_enabled: boolean;
    desktop_enabled: boolean;
    sound_enabled: boolean;
    min_severity: Severity;
  };
}

export interface BaselineAuditRecord {
  id: number;
  path: string;
  action: string;
  previous_hash: string | null;
  new_hash: string | null;
  authorized_by: string;
  reason: string;
  timestamp: string;
}
