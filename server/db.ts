import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FileGuardConfig } from './types.ts';

export class FileGuardDatabase {
  public readonly dbPath: string;
  public readonly backupDir: string;
  public readonly db: DatabaseSync;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.dbPath = path.join(dataDir, 'fileguard.db');
    this.backupDir = path.join(dataDir, 'backups');
    fs.mkdirSync(this.backupDir, { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.init();
  }

  private init(): void {
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 10000;

      CREATE TABLE IF NOT EXISTS monitored_paths (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        is_critical INTEGER NOT NULL DEFAULT 0,
        recursive INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS file_inventory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        extension TEXT NOT NULL DEFAULT '',
        size INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT NOT NULL,
        permissions TEXT,
        inode TEXT,
        baseline_status TEXT NOT NULL DEFAULT 'NEW',
        created_at TEXT,
        modified_at TEXT NOT NULL,
        last_scanned_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_inventory_name ON file_inventory(name);
      CREATE INDEX IF NOT EXISTS ix_inventory_status ON file_inventory(baseline_status);
      CREATE INDEX IF NOT EXISTS ix_inventory_sha256 ON file_inventory(sha256);

      CREATE TABLE IF NOT EXISTS baselines (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        extension TEXT NOT NULL DEFAULT '',
        size INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT NOT NULL,
        permissions TEXT,
        created_at TEXT,
        modified_at TEXT NOT NULL,
        baseline_created_at TEXT NOT NULL,
        authorized_by TEXT NOT NULL DEFAULT 'system_initial_scan',
        version INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS ix_baselines_sha256 ON baselines(sha256);

      CREATE TABLE IF NOT EXISTS baseline_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL,
        action TEXT NOT NULL,
        previous_hash TEXT,
        new_hash TEXT,
        authorized_by TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        timestamp TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_baseline_audit_ts ON baseline_audit(timestamp);

      CREATE TABLE IF NOT EXISTS events (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        file_path TEXT NOT NULL,
        file_name TEXT NOT NULL,
        previous_path TEXT,
        previous_hash TEXT,
        current_hash TEXT,
        file_size INTEGER NOT NULL DEFAULT 0,
        timestamp TEXT NOT NULL,
        source TEXT NOT NULL,
        verification_status TEXT NOT NULL DEFAULT 'CONFIRMED',
        details TEXT NOT NULL DEFAULT '',
        permissions_before TEXT,
        permissions_after TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_events_type_ts ON events(event_type, timestamp);
      CREATE INDEX IF NOT EXISTS ix_events_path ON events(file_path);
      CREATE INDEX IF NOT EXISTS ix_events_source ON events(source);

      CREATE TABLE IF NOT EXISTS alerts (
        alert_id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        rule_id TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        file_path TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        acknowledged INTEGER NOT NULL DEFAULT 0,
        acknowledged_at TEXT,
        acknowledged_by TEXT,
        resolved INTEGER NOT NULL DEFAULT 0,
        resolved_at TEXT,
        resolved_by TEXT,
        notification_suppressed INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY(event_id) REFERENCES events(event_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS ix_alerts_sev_res ON alerts(severity, resolved);
      CREATE INDEX IF NOT EXISTS ix_alerts_ts ON alerts(timestamp);

      CREATE TABLE IF NOT EXISTS alert_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        alert_id TEXT NOT NULL,
        action TEXT NOT NULL,
        actor TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        timestamp TEXT NOT NULL,
        FOREIGN KEY(alert_id) REFERENCES alerts(alert_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS ix_alert_history_alert ON alert_history(alert_id);

      CREATE TABLE IF NOT EXISTS configurations (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scan_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scan_type TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        files_scanned INTEGER NOT NULL DEFAULT 0,
        events_detected INTEGER NOT NULL DEFAULT 0,
        errors_count INTEGER NOT NULL DEFAULT 0,
        errors_json TEXT NOT NULL DEFAULT '[]',
        complete INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS system_status (
        id INTEGER PRIMARY KEY,
        monitoring_active INTEGER NOT NULL DEFAULT 0,
        watchdog_healthy INTEGER NOT NULL DEFAULT 0,
        reconciler_healthy INTEGER NOT NULL DEFAULT 0,
        last_started_at TEXT,
        last_stopped_at TEXT,
        last_successful_scan_at TEXT,
        last_scan_status TEXT,
        last_error TEXT,
        updated_at TEXT NOT NULL
      );
    `);
  }

  public loadConfig(fallback: FileGuardConfig): FileGuardConfig {
    const row = this.db
      .prepare('SELECT value_json FROM configurations WHERE key = ?')
      .get('main_config') as { value_json: string } | undefined;
    if (!row) {
      this.saveConfig(fallback);
      return fallback;
    }
    try {
      const parsed = JSON.parse(row.value_json) as FileGuardConfig;
      return {
        app: { ...fallback.app, ...(parsed.app || {}) },
        monitoring: { ...fallback.monitoring, ...(parsed.monitoring || {}) },
        alerts: { ...fallback.alerts, ...(parsed.alerts || {}) },
        notifications: { ...fallback.notifications, ...(parsed.notifications || {}) },
      };
    } catch {
      this.saveConfig(fallback);
      return fallback;
    }
  }

  public saveConfig(config: FileGuardConfig): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO configurations (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run('main_config', JSON.stringify(config), now);
  }

  public createBackup(): string {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Proceed with direct snapshot copy if checkpoint is busy
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(this.backupDir, `fileguard-backup-${stamp}.db`);
    fs.copyFileSync(this.dbPath, dest);
    return dest;
  }

  public close(): void {
    this.db.close();
  }
}
