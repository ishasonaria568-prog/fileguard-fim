export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';

export type EventType =
  | 'CREATED'
  | 'MODIFIED'
  | 'DELETED'
  | 'RENAMED'
  | 'DIRECTORY_CREATED'
  | 'DIRECTORY_DELETED'
  | 'PERMISSION_CHANGED'
  | 'MONITORING_STARTED'
  | 'MONITORING_STOPPED'
  | 'BASELINE_CREATED'
  | 'SCAN_COMPLETED'
  | 'RECOVERY_SCAN_COMPLETED';

export type BaselineStatus = 'MATCH' | 'MODIFIED' | 'NEW' | 'PERMISSION_CHANGED';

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

export interface FileMetadata {
  name: string;
  path: string;
  extension: string;
  size: number;
  sha256: string;
  permissions: string;
  inode: string | null;
  created_at: string;
  modified_at: string;
}
