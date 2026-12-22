import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FileGuardDatabase } from './db.ts';
import type {
  AlertRule,
  BaselineStatus,
  EventType,
  FileGuardConfig,
  FileMetadata,
  Severity,
} from './types.ts';

const SEVERITY_RANK: Record<Severity, number> = {
  INFO: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

const INFO_EVENT_TYPES = new Set<EventType>([
  'MONITORING_STARTED',
  'MONITORING_STOPPED',
  'BASELINE_CREATED',
  'SCAN_COMPLETED',
  'RECOVERY_SCAN_COMPLETED',
]);

export const DEFAULT_CONFIG: FileGuardConfig = {
  app: {
    name: 'FileGuard FIM',
    version: '1.0.0',
    retention_days: 90,
  },
  monitoring: {
    excluded_patterns: [
      '*.tmp',
      '*.swp',
      '*.swx',
      '*.part',
      '*.crdownload',
      '*~',
      '.DS_Store',
      'Thumbs.db',
      '*.pyc',
      '*.db-wal',
      '*.db-shm',
    ],
    excluded_directories: ['data', 'logs', '.git', '__pycache__', 'venv', '.venv', 'node_modules', 'dist'],
    follow_symlinks: false,
    chunk_size_bytes: 65536,
    stable_hash_delay_ms: 120,
    stable_hash_retries: 3,
    event_debounce_ms: 350,
    rename_correlation_window_ms: 1500,
    max_file_size_mb: 512,
    reconciliation_interval_seconds: 60,
    enable_realtime_watcher: true,
    enable_periodic_reconciliation: true,
  },
  alerts: {
    dedup_window_seconds: 30,
    rules: [
      {
        id: 'rule-critical-protected',
        name: 'Critical Protected File Change',
        enabled: true,
        event_types: ['MODIFIED', 'DELETED', 'RENAMED', 'PERMISSION_CHANGED'],
        path_patterns: ['*shadow*', '*passwd*', '*sudoers*', '*id_rsa*', '*authorized_keys*', '*.env', '*secret*', '*security*', '*auth*'],
        severity: 'CRITICAL',
        description: 'Integrity change detected on a sensitive or explicitly protected file.',
      },
      {
        id: 'rule-high-config-delete',
        name: 'Protected Configuration Deletion',
        enabled: true,
        event_types: ['DELETED'],
        path_patterns: ['*.conf', '*.cfg', '*.ini', '*.yaml', '*.yml', '*.json', '*.toml', '*.xml', '*.env'],
        severity: 'HIGH',
        description: 'A monitored configuration file was deleted.',
      },
      {
        id: 'rule-high-exec-change',
        name: 'Executable or Script Modification',
        enabled: true,
        event_types: ['MODIFIED', 'RENAMED', 'PERMISSION_CHANGED'],
        path_patterns: ['*.sh', '*.ps1', '*.bat', '*.exe', '*.dll', '*.so', '*.py', '*.js', '*.ts'],
        severity: 'HIGH',
        description: 'An executable, library, or script file changed integrity or permissions.',
      },
      {
        id: 'rule-medium-config-mod',
        name: 'Configuration File Modification',
        enabled: true,
        event_types: ['MODIFIED', 'RENAMED', 'PERMISSION_CHANGED'],
        path_patterns: ['*.conf', '*.cfg', '*.ini', '*.yaml', '*.yml', '*.json', '*.toml', '*.xml'],
        severity: 'MEDIUM',
        description: 'A monitored configuration file was modified or renamed.',
      },
      {
        id: 'rule-medium-default-mod',
        name: 'Monitored File Modification',
        enabled: true,
        event_types: ['MODIFIED', 'DELETED', 'RENAMED', 'PERMISSION_CHANGED'],
        path_patterns: ['*'],
        severity: 'MEDIUM',
        description: 'A monitored file diverged from its trusted baseline state.',
      },
      {
        id: 'rule-low-created',
        name: 'New File Created',
        enabled: true,
        event_types: ['CREATED', 'DIRECTORY_CREATED'],
        path_patterns: ['*'],
        severity: 'LOW',
        description: 'A new file or directory appeared inside a monitored path.',
      },
      {
        id: 'rule-low-dir-deleted',
        name: 'Directory Deleted',
        enabled: true,
        event_types: ['DIRECTORY_DELETED'],
        path_patterns: ['*'],
        severity: 'LOW',
        description: 'A monitored directory was removed.',
      },
    ],
  },
  notifications: {
    dashboard_enabled: true,
    desktop_enabled: false,
    sound_enabled: false,
    min_severity: 'MEDIUM',
  },
};

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .trim()
    .toLowerCase()
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatPermissions(mode: number): string {
  return `0${(mode & 0o777).toString(8)}`;
}

async function computeSha256Chunked(filePath: string, chunkSize: number, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let total = 0;
    const stream = fs.createReadStream(filePath, { highWaterMark: Math.max(4096, chunkSize) });
    stream.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        stream.destroy(new Error(`File exceeds max size limit (${maxBytes} bytes)`));
        return;
      }
      hash.update(chunk);
    });
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

interface PendingDelete {
  filePath: string;
  previousHash: string | null;
  fileSize: number;
  inode: string | null;
  atMs: number;
}

export interface ScanSummary {
  status: string;
  files_scanned: number;
  events_detected: number;
  errors_count: number;
  complete: boolean;
}

export class FileGuardEngine {
  public readonly workspaceRoot: string;
  public readonly sandboxDir: string;
  public readonly dataDir: string;
  public readonly logsDir: string;
  public config: FileGuardConfig;

  private readonly storage: FileGuardDatabase;
  private watchers: fs.FSWatcher[] = [];
  private reconcilerTimer: NodeJS.Timeout | null = null;
  private flushTimer: NodeJS.Timeout | null = null;
  private scanInFlight = false;
  private watcherHealthy = false;
  private lastError: string | null = null;
  private recentFingerprints = new Map<string, number>();
  private lastAlertNotify = new Map<string, number>();
  private pendingDeletes: PendingDelete[] = [];
  private pendingEventTimers = new Map<string, NodeJS.Timeout>();
  private listeners = new Set<(payload: { type: string; data: unknown }) => void>();

  constructor(workspaceRoot: string, storage: FileGuardDatabase) {
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.dataDir = path.join(this.workspaceRoot, 'data');
    this.logsDir = path.join(this.workspaceRoot, 'logs');
    this.sandboxDir = path.join(this.workspaceRoot, 'monitored_sandbox');
    this.storage = storage;
    fs.mkdirSync(this.logsDir, { recursive: true });
    this.config = this.storage.loadConfig(DEFAULT_CONFIG);
    this.ensureDefaultMonitoredSandbox();
  }

  public subscribe(fn: (payload: { type: string; data: unknown }) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(type: string, data: unknown): void {
    for (const fn of this.listeners) {
      try {
        fn({ type, data });
      } catch {
        // Ignore disconnected stream listeners
      }
    }
  }

  private ensureDefaultMonitoredSandbox(): void {
    if (!fs.existsSync(this.sandboxDir)) {
      fs.mkdirSync(this.sandboxDir, { recursive: true });
      fs.mkdirSync(path.join(this.sandboxDir, 'config'), { recursive: true });
      fs.mkdirSync(path.join(this.sandboxDir, 'scripts'), { recursive: true });
      fs.writeFileSync(
        path.join(this.sandboxDir, 'config', 'app.conf'),
        '# FileGuard FIM monitored application configuration\nbind_host=127.0.0.1\nstrict_mode=true\nmax_connections=128\n',
        'utf-8'
      );
      fs.writeFileSync(
        path.join(this.sandboxDir, 'config', 'security_policy.env'),
        'AUTH_ENFORCED=true\nSESSION_TIMEOUT_SECONDS=1800\nALLOW_ANONYMOUS=false\n',
        'utf-8'
      );
      fs.writeFileSync(
        path.join(this.sandboxDir, 'scripts', 'healthcheck.sh'),
        '#!/usr/bin/env bash\nset -euo pipefail\necho "Endpoint health check OK"\n',
        'utf-8'
      );
      fs.writeFileSync(
        path.join(this.sandboxDir, 'README_MONITORED.txt'),
        'Files inside monitored_sandbox/ are actively monitored by FileGuard FIM.\nEdit, add, rename, or remove files here to verify real-time detection and SHA-256 baseline checks.\n',
        'utf-8'
      );
    }

    const existing = this.storage.db.prepare('SELECT COUNT(*) as cnt FROM monitored_paths').get() as { cnt: number };
    if (existing.cnt === 0) {
      const now = new Date().toISOString();
      this.storage.db
        .prepare(
          `INSERT OR IGNORE INTO monitored_paths (path, label, enabled, is_critical, recursive, created_at, updated_at)
           VALUES (?, ?, 1, 1, 1, ?, ?)`
        )
        .run(this.sandboxDir, 'Endpoint Verification Sandbox', now, now);
    }
  }

  public isExcluded(targetPath: string): boolean {
    const resolved = path.resolve(targetPath);
    if (
      resolved === this.dataDir ||
      resolved.startsWith(this.dataDir + path.sep) ||
      resolved === this.logsDir ||
      resolved.startsWith(this.logsDir + path.sep)
    ) {
      return true;
    }

    const parts = resolved.split(path.sep).map((p) => p.toLowerCase());
    for (const dir of this.config.monitoring.excluded_directories) {
      if (dir && parts.includes(dir.toLowerCase())) {
        return true;
      }
    }

    const baseName = path.basename(resolved).toLowerCase();
    for (const pattern of this.config.monitoring.excluded_patterns) {
      if (!pattern) continue;
      const re = globToRegExp(pattern);
      if (re.test(baseName) || re.test(resolved.toLowerCase())) {
        return true;
      }
    }
    return false;
  }

  public validateUserPath(rawPath: string): { ok: true; resolved: string } | { ok: false; error: string } {
    if (!rawPath || typeof rawPath !== 'string') {
      return { ok: false, error: 'Monitoring path must be a non-empty string.' };
    }
    if (rawPath.includes('\0')) {
      return { ok: false, error: 'Monitoring path contains invalid characters.' };
    }
    const resolved = path.resolve(rawPath.trim());
    if (resolved === path.parse(resolved).root) {
      return { ok: false, error: 'Refusing to monitor the entire filesystem root directory.' };
    }
    // Keep browser-submitted path additions confined to the workspace directory
    if (resolved !== this.workspaceRoot && !resolved.startsWith(this.workspaceRoot + path.sep)) {
      return {
        ok: false,
        error: `For sandbox safety in the live preview, add paths inside ${this.workspaceRoot} (the standalone Python package supports any local directory).`,
      };
    }
    if (
      resolved === this.dataDir ||
      resolved.startsWith(this.dataDir + path.sep) ||
      resolved === this.logsDir ||
      resolved.startsWith(this.logsDir + path.sep)
    ) {
      return { ok: false, error: 'Cannot monitor internal database or log directories.' };
    }
    if (!fs.existsSync(resolved)) {
      return { ok: false, error: `Path does not exist: ${resolved}` };
    }
    const stat = fs.lstatSync(resolved);
    if (stat.isSymbolicLink() && !this.config.monitoring.follow_symlinks) {
      return { ok: false, error: 'Symbolic links are excluded by security policy.' };
    }
    if (!stat.isDirectory() && !stat.isFile()) {
      return { ok: false, error: 'Path must be a regular file or directory.' };
    }
    try {
      fs.accessSync(resolved, fs.constants.R_OK);
    } catch {
      return { ok: false, error: 'Path is not readable by the server process.' };
    }
    return { ok: true, resolved };
  }

  public async collectStableMetadata(filePath: string): Promise<FileMetadata> {
    const resolved = path.resolve(filePath);
    const delayMs = Math.max(0, this.config.monitoring.stable_hash_delay_ms);
    const retries = Math.max(1, this.config.monitoring.stable_hash_retries);
    const chunkSize = Math.max(4096, this.config.monitoring.chunk_size_bytes);
    const maxBytes = Math.max(1, this.config.monitoring.max_file_size_mb) * 1024 * 1024;

    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= retries; attempt++) {
      const before = fs.lstatSync(resolved);
      if (before.isSymbolicLink() && !this.config.monitoring.follow_symlinks) {
        throw new Error(`Symlink excluded by policy: ${resolved}`);
      }
      if (!before.isFile()) {
        throw new Error(`Not a regular file: ${resolved}`);
      }
      const digest = await computeSha256Chunked(resolved, chunkSize, maxBytes);
      if (delayMs > 0 && attempt < retries) {
        await sleep(delayMs);
      }
      const after = fs.lstatSync(resolved);
      if (before.size === after.size && before.mtimeMs === after.mtimeMs) {
        return {
          name: path.basename(resolved),
          path: resolved,
          extension: path.extname(resolved).toLowerCase(),
          size: after.size,
          sha256: digest,
          permissions: formatPermissions(after.mode),
          inode: after.ino ? String(after.ino) : null,
          created_at: (after.birthtime || after.ctime || after.mtime).toISOString(),
          modified_at: after.mtime.toISOString(),
        };
      }
      lastErr = new Error(`File changed while hashing (attempt ${attempt}): ${resolved}`);
    }
    throw lastErr instanceof Error ? lastErr : new Error(`Unable to obtain stable hash for ${resolved}`);
  }

  public getEnabledPaths(): string[] {
    const rows = this.storage.db
      .prepare('SELECT path FROM monitored_paths WHERE enabled = 1 ORDER BY id ASC')
      .all() as Array<{ path: string }>;
    return rows.map((r) => r.path);
  }

  public async start(): Promise<void> {
    const enabled = this.getEnabledPaths();
    const baselineCount = (this.storage.db.prepare('SELECT COUNT(*) as cnt FROM baselines').get() as { cnt: number }).cnt;
    const now = new Date().toISOString();

    this.restartWatchers();
    this.startSchedulers();

    this.updateSystemStatus({
      monitoring_active: this.watcherHealthy || this.reconcilerTimer !== null,
      watchdog_healthy: this.watcherHealthy,
      reconciler_healthy: this.reconcilerTimer !== null,
      last_started_at: now,
      last_error: this.lastError,
    });

    this.persistEvent({
      event_type: 'MONITORING_STARTED',
      file_path: this.workspaceRoot,
      source: 'SYSTEM',
      details: `Monitoring started for ${enabled.length} path(s). Real-time watcher=${this.watcherHealthy ? 'active' : 'inactive'}.`,
    });

    if (enabled.length > 0) {
      if (baselineCount === 0) {
        await this.runInitialBaselineScan();
      } else {
        await this.runReconciliationScan('RECOVERY', 'RECOVERY_SCAN');
      }
    }
  }

  public stop(): void {
    this.stopWatchers();
    if (this.reconcilerTimer) {
      clearInterval(this.reconcilerTimer);
      this.reconcilerTimer = null;
    }
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    for (const timer of this.pendingEventTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingEventTimers.clear();
    this.flushExpiredDeletes();

    this.updateSystemStatus({
      monitoring_active: false,
      watchdog_healthy: false,
      reconciler_healthy: false,
      last_stopped_at: new Date().toISOString(),
    });
    this.persistEvent({
      event_type: 'MONITORING_STOPPED',
      file_path: this.workspaceRoot,
      source: 'SYSTEM',
      details: 'FileGuard FIM monitoring stopped gracefully.',
    });
  }

  public restartWatchers(): void {
    this.stopWatchers();
    if (!this.config.monitoring.enable_realtime_watcher) {
      this.watcherHealthy = false;
      this.updateSystemStatus({ watchdog_healthy: false, monitoring_active: this.reconcilerTimer !== null });
      return;
    }

    const enabled = this.getEnabledPaths();
    let attached = 0;
    this.lastError = null;

    for (const target of enabled) {
      if (!fs.existsSync(target)) {
        this.lastError = `Monitored path missing: ${target}`;
        continue;
      }
      const stat = fs.lstatSync(target);
      const watchRoot = stat.isDirectory() ? target : path.dirname(target);
      try {
        const watcher = fs.watch(watchRoot, { recursive: stat.isDirectory() }, (_eventType, filename) => {
          if (!filename) return;
          const candidate = path.resolve(watchRoot, String(filename));
          if (stat.isFile() && candidate !== target) return;
          if (this.isExcluded(candidate)) return;
          this.scheduleRealtimeInspect(candidate);
        });
        watcher.on('error', (err) => {
          this.lastError = err.message;
          this.watcherHealthy = false;
          this.updateSystemStatus({ watchdog_healthy: false, last_error: err.message });
        });
        this.watchers.push(watcher);
        attached++;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
      }
    }

    this.watcherHealthy = attached > 0 && enabled.length > 0;
    this.updateSystemStatus({
      monitoring_active: this.watcherHealthy || this.reconcilerTimer !== null,
      watchdog_healthy: this.watcherHealthy,
      reconciler_healthy: this.reconcilerTimer !== null,
      last_error: this.lastError,
    });
  }

  private stopWatchers(): void {
    for (const w of this.watchers) {
      try {
        w.close();
      } catch {
        // Ignore close errors
      }
    }
    this.watchers = [];
    this.watcherHealthy = false;
  }

  public startSchedulers(): void {
    if (this.reconcilerTimer) {
      clearInterval(this.reconcilerTimer);
      this.reconcilerTimer = null;
    }
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    this.flushTimer = setInterval(() => this.flushExpiredDeletes(), 400);
    if (this.config.monitoring.enable_periodic_reconciliation) {
      const intervalMs = Math.max(10, this.config.monitoring.reconciliation_interval_seconds) * 1000;
      this.reconcilerTimer = setInterval(() => {
        void this.runReconciliationScan('RECONCILIATION', 'RECONCILIATION');
      }, intervalMs);
    }
    this.updateSystemStatus({ reconciler_healthy: this.reconcilerTimer !== null });
  }

  private scheduleRealtimeInspect(candidatePath: string): void {
    const prevTimer = this.pendingEventTimers.get(candidatePath);
    if (prevTimer) clearTimeout(prevTimer);
    const delay = Math.max(120, Math.min(800, this.config.monitoring.event_debounce_ms));
    const timer = setTimeout(() => {
      this.pendingEventTimers.delete(candidatePath);
      void this.inspectSingleRealtimePath(candidatePath);
    }, delay);
    this.pendingEventTimers.set(candidatePath, timer);
  }

  private async inspectSingleRealtimePath(candidatePath: string): Promise<void> {
    if (this.isExcluded(candidatePath)) return;
    const exists = fs.existsSync(candidatePath);

    if (!exists) {
      const inv = this.getInventoryRow(candidatePath);
      if (!inv) return;
      this.storage.db.prepare('DELETE FROM file_inventory WHERE path = ?').run(candidatePath);
      this.pendingDeletes.push({
        filePath: candidatePath,
        previousHash: inv.sha256,
        fileSize: inv.size,
        inode: inv.inode,
        atMs: Date.now(),
      });
      return;
    }

    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(candidatePath);
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      const key = `DIR_CREATE|${candidatePath}`;
      if (!this.isDuplicateFingerprint(key)) {
        this.persistEvent({
          event_type: 'DIRECTORY_CREATED',
          file_path: candidatePath,
          source: 'WATCHDOG',
          details: 'Directory detected inside monitored path.',
        });
      }
      return;
    }
    if (!stat.isFile()) return;

    let meta: FileMetadata;
    try {
      meta = await this.collectStableMetadata(candidatePath);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      return;
    }

    const inv = this.getInventoryRow(meta.path);
    if (!inv) {
      const matched = this.tryCorrelateRename(meta);
      const status = this.computeBaselineStatus(meta);
      this.upsertInventory(meta, status);
      if (matched) {
        this.persistEvent({
          event_type: 'RENAMED',
          file_path: meta.path,
          previous_path: matched.filePath,
          previous_hash: matched.previousHash,
          current_hash: meta.sha256,
          file_size: meta.size,
          source: 'WATCHDOG',
          details: `Correlated rename/move from ${path.basename(matched.filePath)} (SHA-256 and size match).`,
          permissions_after: meta.permissions,
        });
      } else {
        this.persistEvent({
          event_type: 'CREATED',
          file_path: meta.path,
          previous_hash: null,
          current_hash: meta.sha256,
          file_size: meta.size,
          source: 'WATCHDOG',
          details: 'New file created inside monitored path.',
          permissions_after: meta.permissions,
        });
      }
      return;
    }

    const status = this.computeBaselineStatus(meta);
    this.upsertInventory(meta, status);

    if (inv.sha256 !== meta.sha256) {
      if (!this.isDuplicateFingerprint(`MODIFIED|${meta.path}|${meta.sha256}`)) {
        this.persistEvent({
          event_type: 'MODIFIED',
          file_path: meta.path,
          previous_hash: inv.sha256,
          current_hash: meta.sha256,
          file_size: meta.size,
          source: 'WATCHDOG',
          details: 'SHA-256 digest changed from previous inventory state.',
          permissions_before: inv.permissions,
          permissions_after: meta.permissions,
        });
      }
    } else if (inv.permissions && inv.permissions !== meta.permissions) {
      if (!this.isDuplicateFingerprint(`PERM|${meta.path}|${meta.permissions}`)) {
        this.persistEvent({
          event_type: 'PERMISSION_CHANGED',
          file_path: meta.path,
          previous_hash: inv.sha256,
          current_hash: meta.sha256,
          file_size: meta.size,
          source: 'WATCHDOG',
          details: `Permissions changed from ${inv.permissions} to ${meta.permissions}.`,
          permissions_before: inv.permissions,
          permissions_after: meta.permissions,
        });
      }
    }
  }

  private tryCorrelateRename(meta: FileMetadata): PendingDelete | null {
    const windowMs = Math.max(300, this.config.monitoring.rename_correlation_window_ms);
    const now = Date.now();
    const idx = this.pendingDeletes.findIndex((p) => {
      if (now - p.atMs > windowMs) return false;
      if (p.filePath === meta.path) return false;
      if (meta.inode && p.inode && meta.inode === p.inode) return true;
      return Boolean(p.previousHash && p.previousHash === meta.sha256 && p.fileSize === meta.size && meta.size > 0);
    });
    if (idx === -1) return null;
    const [matched] = this.pendingDeletes.splice(idx, 1);
    return matched;
  }

  private flushExpiredDeletes(): void {
    const windowMs = Math.max(300, this.config.monitoring.rename_correlation_window_ms);
    const now = Date.now();
    const stillPending: PendingDelete[] = [];
    for (const item of this.pendingDeletes) {
      if (now - item.atMs >= windowMs) {
        this.persistEvent({
          event_type: 'DELETED',
          file_path: item.filePath,
          previous_hash: item.previousHash,
          current_hash: null,
          file_size: item.fileSize,
          source: 'WATCHDOG',
          details: 'File deletion confirmed after rename correlation window.',
        });
      } else {
        stillPending.push(item);
      }
    }
    this.pendingDeletes = stillPending;
  }

  private isDuplicateFingerprint(key: string): boolean {
    const now = Date.now();
    const windowMs = Math.max(100, this.config.monitoring.event_debounce_ms);
    for (const [k, ts] of this.recentFingerprints.entries()) {
      if (now - ts > Math.max(windowMs * 4, 2000)) {
        this.recentFingerprints.delete(k);
      }
    }
    const prev = this.recentFingerprints.get(key);
    if (prev !== undefined && now - prev < windowMs) return true;
    this.recentFingerprints.set(key, now);
    return false;
  }

  private async scanAllTargets(): Promise<{
    startedAt: string;
    finishedAt: string;
    complete: boolean;
    files: Map<string, FileMetadata>;
    errors: Array<{ path: string; error_type: string; message: string }>;
  }> {
    const startedAt = new Date().toISOString();
    const files = new Map<string, FileMetadata>();
    const errors: Array<{ path: string; error_type: string; message: string }> = [];
    let complete = true;

    const walk = async (dir: string): Promise<void> => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (err) {
        complete = false;
        errors.push({ path: dir, error_type: 'ReadDirError', message: err instanceof Error ? err.message : String(err) });
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (this.isExcluded(full)) continue;
        if (entry.isSymbolicLink() && !this.config.monitoring.follow_symlinks) continue;
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile()) {
          try {
            const meta = await this.collectStableMetadata(full);
            files.set(meta.path, meta);
          } catch (err) {
            complete = false;
            errors.push({ path: full, error_type: 'HashError', message: err instanceof Error ? err.message : String(err) });
          }
        }
      }
    };

    for (const target of this.getEnabledPaths()) {
      if (!fs.existsSync(target)) {
        complete = false;
        errors.push({ path: target, error_type: 'PATH_MISSING', message: `Monitored path does not exist: ${target}` });
        continue;
      }
      const stat = fs.lstatSync(target);
      if (stat.isDirectory()) {
        await walk(target);
      } else if (stat.isFile() && !this.isExcluded(target)) {
        try {
          const meta = await this.collectStableMetadata(target);
          files.set(meta.path, meta);
        } catch (err) {
          complete = false;
          errors.push({ path: target, error_type: 'HashError', message: err instanceof Error ? err.message : String(err) });
        }
      }
    }

    return { startedAt, finishedAt: new Date().toISOString(), complete, files, errors };
  }

  public async runInitialBaselineScan(): Promise<ScanSummary> {
    if (this.scanInFlight) {
      return { status: 'BUSY', files_scanned: 0, events_detected: 0, errors_count: 0, complete: false };
    }
    this.scanInFlight = true;
    try {
      const scan = await this.scanAllTargets();
      const now = new Date().toISOString();
      let added = 0;

      for (const meta of scan.files.values()) {
        const existingBase = this.storage.db.prepare('SELECT id FROM baselines WHERE path = ?').get(meta.path);
        if (!existingBase) {
          this.storage.db
            .prepare(
              `INSERT INTO baselines (path, name, extension, size, sha256, permissions, created_at, modified_at, baseline_created_at, authorized_by, version)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
            )
            .run(meta.path, meta.name, meta.extension, meta.size, meta.sha256, meta.permissions, meta.created_at, meta.modified_at, now, 'system_initial_scan');
          this.storage.db
            .prepare(
              `INSERT INTO baseline_audit (path, action, previous_hash, new_hash, authorized_by, reason, timestamp)
               VALUES (?, 'INITIAL', NULL, ?, 'system_initial_scan', 'Initial baseline creation', ?)`
            )
            .run(meta.path, meta.sha256, now);
          added++;
        }
        this.upsertInventory(meta, this.computeBaselineStatus(meta));
      }

      const status = !scan.complete ? 'INCOMPLETE' : scan.errors.length ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
      this.storage.db
        .prepare(
          `INSERT INTO scan_history (scan_type, status, started_at, finished_at, files_scanned, events_detected, errors_count, errors_json, complete)
           VALUES ('INITIAL_BASELINE', ?, ?, ?, ?, 0, ?, ?, ?)`
        )
        .run(status, scan.startedAt, scan.finishedAt, scan.files.size, scan.errors.length, JSON.stringify(scan.errors), scan.complete ? 1 : 0);

      this.updateSystemStatus({
        last_successful_scan_at: scan.complete ? scan.finishedAt : undefined,
        last_scan_status: status,
        last_error: scan.errors[0]?.message ?? null,
      });

      this.persistEvent({
        event_type: 'BASELINE_CREATED',
        file_path: this.workspaceRoot,
        source: 'SCANNER',
        details: `Baseline created for ${added} file(s); ${scan.files.size} scanned; status=${status}.`,
      });

      return { status, files_scanned: scan.files.size, events_detected: 0, errors_count: scan.errors.length, complete: scan.complete };
    } finally {
      this.scanInFlight = false;
    }
  }

  public async runReconciliationScan(
    scanType = 'RECONCILIATION',
    source = 'RECONCILIATION'
  ): Promise<ScanSummary> {
    if (this.scanInFlight) {
      return { status: 'BUSY', files_scanned: 0, events_detected: 0, errors_count: 0, complete: false };
    }
    this.scanInFlight = true;
    try {
      const scan = await this.scanAllTargets();
      const invRows = this.storage.db
        .prepare('SELECT path, name, size, sha256, permissions FROM file_inventory')
        .all() as Array<{ path: string; name: string; size: number; sha256: string; permissions: string | null }>;
      const invMap = new Map(invRows.map((r) => [r.path, r]));

      const addedPaths: string[] = [];
      const removedPaths: string[] = [];
      const commonPaths: string[] = [];

      for (const p of scan.files.keys()) {
        if (invMap.has(p)) commonPaths.push(p);
        else addedPaths.push(p);
      }
      for (const p of invMap.keys()) {
        if (!scan.files.has(p)) removedPaths.push(p);
      }

      const detectedEvents: Array<Parameters<FileGuardEngine['persistEvent']>[0]> = [];
      const unmatchedAdded = new Set(addedPaths);
      const unmatchedRemoved = new Set(removedPaths);

      // Correlate unambiguous 1-to-1 renames
      const removedBySig = new Map<string, string[]>();
      for (const rpath of removedPaths) {
        const inv = invMap.get(rpath)!;
        if (inv.sha256 && inv.size > 0) {
          const sig = `${inv.sha256}|${inv.size}`;
          removedBySig.set(sig, [...(removedBySig.get(sig) || []), rpath]);
        }
      }
      for (const apath of addedPaths) {
        const meta = scan.files.get(apath)!;
        const sig = `${meta.sha256}|${meta.size}`;
        const matches = removedBySig.get(sig);
        if (meta.size > 0 && matches && matches.length === 1) {
          const oldPath = matches.pop()!;
          unmatchedAdded.delete(apath);
          unmatchedRemoved.delete(oldPath);
          const oldInv = invMap.get(oldPath)!;
          this.storage.db.prepare('DELETE FROM file_inventory WHERE path = ?').run(oldPath);
          detectedEvents.push({
            event_type: 'RENAMED',
            file_path: apath,
            previous_path: oldPath,
            previous_hash: oldInv.sha256,
            current_hash: meta.sha256,
            file_size: meta.size,
            source,
            details: `Reconciliation correlated rename/move from ${path.basename(oldPath)}.`,
            permissions_after: meta.permissions,
          });
        }
      }

      for (const apath of unmatchedAdded) {
        const meta = scan.files.get(apath)!;
        detectedEvents.push({
          event_type: 'CREATED',
          file_path: apath,
          previous_hash: null,
          current_hash: meta.sha256,
          file_size: meta.size,
          source,
          details: 'New file detected during reconciliation scan.',
          permissions_after: meta.permissions,
        });
      }

      const errorRoots = new Set(scan.errors.map((e) => e.path));
      for (const rpath of unmatchedRemoved) {
        const blocked = [...errorRoots].some((er) => rpath === er || rpath.startsWith(er + path.sep));
        if (blocked) continue;
        const oldInv = invMap.get(rpath)!;
        this.storage.db.prepare('DELETE FROM file_inventory WHERE path = ?').run(rpath);
        detectedEvents.push({
          event_type: 'DELETED',
          file_path: rpath,
          previous_hash: oldInv.sha256,
          current_hash: null,
          file_size: oldInv.size,
          source,
          details: 'File missing during reconciliation scan.',
          permissions_before: oldInv.permissions,
        });
      }

      for (const cpath of commonPaths) {
        const meta = scan.files.get(cpath)!;
        const oldInv = invMap.get(cpath)!;
        if (oldInv.sha256 !== meta.sha256) {
          detectedEvents.push({
            event_type: 'MODIFIED',
            file_path: cpath,
            previous_hash: oldInv.sha256,
            current_hash: meta.sha256,
            file_size: meta.size,
            source,
            details: 'SHA-256 mismatch detected during reconciliation scan.',
            permissions_before: oldInv.permissions,
            permissions_after: meta.permissions,
          });
        } else if (oldInv.permissions && oldInv.permissions !== meta.permissions) {
          detectedEvents.push({
            event_type: 'PERMISSION_CHANGED',
            file_path: cpath,
            previous_hash: oldInv.sha256,
            current_hash: meta.sha256,
            file_size: meta.size,
            source,
            details: `Permissions changed from ${oldInv.permissions} to ${meta.permissions}.`,
            permissions_before: oldInv.permissions,
            permissions_after: meta.permissions,
          });
        }
      }

      for (const meta of scan.files.values()) {
        this.upsertInventory(meta, this.computeBaselineStatus(meta));
      }

      for (const ev of detectedEvents) {
        this.persistEvent(ev);
      }

      const status = !scan.complete ? 'INCOMPLETE' : scan.errors.length ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
      this.storage.db
        .prepare(
          `INSERT INTO scan_history (scan_type, status, started_at, finished_at, files_scanned, events_detected, errors_count, errors_json, complete)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(scanType, status, scan.startedAt, scan.finishedAt, scan.files.size, detectedEvents.length, scan.errors.length, JSON.stringify(scan.errors), scan.complete ? 1 : 0);

      this.updateSystemStatus({
        last_successful_scan_at: scan.complete ? scan.finishedAt : undefined,
        last_scan_status: status,
        last_error: scan.errors[0]?.message ?? null,
      });

      this.persistEvent({
        event_type: scanType === 'RECOVERY' ? 'RECOVERY_SCAN_COMPLETED' : 'SCAN_COMPLETED',
        file_path: this.workspaceRoot,
        source,
        details: `${scanType} completed: status=${status}, files=${scan.files.size}, changes=${detectedEvents.length}, errors=${scan.errors.length}.`,
      });

      return { status, files_scanned: scan.files.size, events_detected: detectedEvents.length, errors_count: scan.errors.length, complete: scan.complete };
    } finally {
      this.scanInFlight = false;
    }
  }

  public async authorizeBaselineUpdate(targetPath: string, authorizedBy: string, reason: string): Promise<{ path: string; sha256: string; authorized_by: string }> {
    const check = this.validateUserPath(targetPath);
    if (!check.ok) throw new Error(check.error);
    const meta = await this.collectStableMetadata(check.resolved);
    const now = new Date().toISOString();
    const actor = authorizedBy.trim() || 'local_admin';
    const note = reason.trim() || 'Authorized baseline update';

    const existing = this.storage.db
      .prepare('SELECT sha256, version FROM baselines WHERE path = ?')
      .get(meta.path) as { sha256: string; version: number } | undefined;

    if (!existing) {
      this.storage.db
        .prepare(
          `INSERT INTO baselines (path, name, extension, size, sha256, permissions, created_at, modified_at, baseline_created_at, authorized_by, version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .run(meta.path, meta.name, meta.extension, meta.size, meta.sha256, meta.permissions, meta.created_at, meta.modified_at, now, actor);
    } else {
      this.storage.db
        .prepare(
          `UPDATE baselines SET size = ?, sha256 = ?, permissions = ?, modified_at = ?, baseline_created_at = ?, authorized_by = ?, version = ?
           WHERE path = ?`
        )
        .run(meta.size, meta.sha256, meta.permissions, meta.modified_at, now, actor, existing.version + 1, meta.path);
    }

    this.storage.db
      .prepare(
        `INSERT INTO baseline_audit (path, action, previous_hash, new_hash, authorized_by, reason, timestamp)
         VALUES (?, 'AUTHORIZED_UPDATE', ?, ?, ?, ?, ?)`
      )
      .run(meta.path, existing?.sha256 ?? null, meta.sha256, actor, note, now);

    this.upsertInventory(meta, 'MATCH');
    this.emit('update', { event: 'BASELINE_AUTHORIZED', path: meta.path });
    return { path: meta.path, sha256: meta.sha256, authorized_by: actor };
  }

  private computeBaselineStatus(meta: FileMetadata): BaselineStatus {
    const base = this.storage.db
      .prepare('SELECT sha256, permissions FROM baselines WHERE path = ?')
      .get(meta.path) as { sha256: string; permissions: string | null } | undefined;
    if (!base) return 'NEW';
    if (base.sha256 !== meta.sha256) return 'MODIFIED';
    if (base.permissions && base.permissions !== meta.permissions) return 'PERMISSION_CHANGED';
    return 'MATCH';
  }

  private getInventoryRow(filePath: string): { path: string; sha256: string; size: number; permissions: string | null; inode: string | null } | undefined {
    return this.storage.db
      .prepare('SELECT path, sha256, size, permissions, inode FROM file_inventory WHERE path = ?')
      .get(filePath) as { path: string; sha256: string; size: number; permissions: string | null; inode: string | null } | undefined;
  }

  private upsertInventory(meta: FileMetadata, status: BaselineStatus): void {
    const now = new Date().toISOString();
    this.storage.db
      .prepare(
        `INSERT INTO file_inventory (path, name, extension, size, sha256, permissions, inode, baseline_status, created_at, modified_at, last_scanned_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET
           name = excluded.name,
           extension = excluded.extension,
           size = excluded.size,
           sha256 = excluded.sha256,
           permissions = excluded.permissions,
           inode = excluded.inode,
           baseline_status = excluded.baseline_status,
           modified_at = excluded.modified_at,
           last_scanned_at = excluded.last_scanned_at`
      )
      .run(meta.path, meta.name, meta.extension, meta.size, meta.sha256, meta.permissions, meta.inode, status, meta.created_at, meta.modified_at, now);
  }

  private matchAlertRule(eventType: EventType, filePath: string): AlertRule | null {
    const sorted = [...this.config.alerts.rules]
      .filter((r) => r.enabled)
      .sort((a, b) => (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0));
    const nameLower = path.basename(filePath).toLowerCase();
    const fullLower = filePath.toLowerCase();

    for (const rule of sorted) {
      if (rule.event_types.length > 0 && !rule.event_types.includes(eventType)) continue;
      for (const pat of rule.path_patterns) {
        if (!pat || pat.trim() === '*') return rule;
        const re = globToRegExp(pat);
        if (re.test(nameLower) || re.test(fullLower)) return rule;
      }
    }
    return null;
  }

  private persistEvent(input: {
    event_type: EventType;
    file_path: string;
    source: string;
    previous_path?: string | null;
    previous_hash?: string | null;
    current_hash?: string | null;
    file_size?: number;
    details?: string;
    permissions_before?: string | null;
    permissions_after?: string | null;
  }): void {
    const eventId = `evt-${crypto.randomBytes(6).toString('hex')}`;
    const timestamp = new Date().toISOString();
    const resolvedPath = path.resolve(input.file_path);
    const fileName = path.basename(resolvedPath);

    this.storage.db
      .prepare(
        `INSERT INTO events (
          event_id, event_type, file_path, file_name, previous_path, previous_hash, current_hash,
          file_size, timestamp, source, verification_status, details, permissions_before, permissions_after
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, ?)`
      )
      .run(
        eventId,
        input.event_type,
        resolvedPath,
        fileName,
        input.previous_path ?? null,
        input.previous_hash ?? null,
        input.current_hash ?? null,
        input.file_size ?? 0,
        timestamp,
        input.source,
        input.details ?? '',
        input.permissions_before ?? null,
        input.permissions_after ?? null
      );

    // Log to local file for standalone auditability
    try {
      fs.appendFileSync(
        path.join(this.logsDir, 'fileguard.log'),
        `${timestamp} [${input.source}] ${input.event_type} ${resolvedPath}\n`,
        'utf-8'
      );
    } catch {
      // Keep running even if log append fails
    }

    // Generate corresponding alert
    if (INFO_EVENT_TYPES.has(input.event_type)) {
      const alertId = `alt-${crypto.randomBytes(6).toString('hex')}`;
      const title = input.event_type
        .toLowerCase()
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
      this.storage.db
        .prepare(
          `INSERT INTO alerts (alert_id, event_id, rule_id, severity, title, description, file_path, timestamp, acknowledged, resolved, notification_suppressed)
           VALUES (?, ?, 'system-lifecycle', 'INFO', ?, ?, ?, ?, 0, 0, 1)`
        )
        .run(alertId, eventId, title, input.details ?? title, resolvedPath, timestamp);
      this.storage.db
        .prepare(`INSERT INTO alert_history (alert_id, action, actor, note, timestamp) VALUES (?, 'CREATED', 'alert_engine', ?, ?)`)
        .run(alertId, `System lifecycle alert linked to ${eventId}.`, timestamp);
    } else {
      const rule = this.matchAlertRule(input.event_type, resolvedPath);
      if (rule) {
        const dedupKey = `${rule.id}|${input.event_type}|${resolvedPath}`;
        const dedupWindowMs = Math.max(0, this.config.alerts.dedup_window_seconds) * 1000;
        const nowMs = Date.now();
        const prevMs = this.lastAlertNotify.get(dedupKey);
        const suppressed = dedupWindowMs > 0 && prevMs !== undefined && nowMs - prevMs < dedupWindowMs;
        if (!suppressed) {
          this.lastAlertNotify.set(dedupKey, nowMs);
        }

        const alertId = `alt-${crypto.randomBytes(6).toString('hex')}`;
        const title = `${rule.name}: ${fileName}`;
        const desc = `${rule.description} ${input.details ?? ''}`.trim();
        this.storage.db
          .prepare(
            `INSERT INTO alerts (alert_id, event_id, rule_id, severity, title, description, file_path, timestamp, acknowledged, resolved, notification_suppressed)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
          )
          .run(alertId, eventId, rule.id, rule.severity, title, desc, resolvedPath, timestamp, suppressed ? 1 : 0);
        this.storage.db
          .prepare(`INSERT INTO alert_history (alert_id, action, actor, note, timestamp) VALUES (?, 'CREATED', 'alert_engine', ?, ?)`)
          .run(alertId, `Matched rule ${rule.id} (${rule.severity}) for event ${eventId}.`, timestamp);
      }
    }

    this.emit('event', { event_id: eventId, event_type: input.event_type, file_name: fileName });
  }

  private updateSystemStatus(patch: {
    monitoring_active?: boolean;
    watchdog_healthy?: boolean;
    reconciler_healthy?: boolean;
    last_started_at?: string;
    last_stopped_at?: string;
    last_successful_scan_at?: string;
    last_scan_status?: string;
    last_error?: string | null;
  }): void {
    const now = new Date().toISOString();
    const cur = this.storage.db.prepare('SELECT * FROM system_status WHERE id = 1').get() as Record<string, unknown> | undefined;
    if (!cur) {
      this.storage.db
        .prepare(
          `INSERT INTO system_status (id, monitoring_active, watchdog_healthy, reconciler_healthy, last_started_at, last_stopped_at, last_successful_scan_at, last_scan_status, last_error, updated_at)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          patch.monitoring_active ? 1 : 0,
          patch.watchdog_healthy ? 1 : 0,
          patch.reconciler_healthy ? 1 : 0,
          patch.last_started_at ?? null,
          patch.last_stopped_at ?? null,
          patch.last_successful_scan_at ?? null,
          patch.last_scan_status ?? null,
          patch.last_error ?? null,
          now
        );
      return;
    }

    this.storage.db
      .prepare(
        `UPDATE system_status SET
           monitoring_active = ?,
           watchdog_healthy = ?,
           reconciler_healthy = ?,
           last_started_at = ?,
           last_stopped_at = ?,
           last_successful_scan_at = ?,
           last_scan_status = ?,
           last_error = ?,
           updated_at = ?
         WHERE id = 1`
      )
      .run(
        patch.monitoring_active !== undefined ? (patch.monitoring_active ? 1 : 0) : (cur.monitoring_active as number),
        patch.watchdog_healthy !== undefined ? (patch.watchdog_healthy ? 1 : 0) : (cur.watchdog_healthy as number),
        patch.reconciler_healthy !== undefined ? (patch.reconciler_healthy ? 1 : 0) : (cur.reconciler_healthy as number),
        patch.last_started_at !== undefined ? patch.last_started_at : (cur.last_started_at as string | null),
        patch.last_stopped_at !== undefined ? patch.last_stopped_at : (cur.last_stopped_at as string | null),
        patch.last_successful_scan_at !== undefined ? patch.last_successful_scan_at : (cur.last_successful_scan_at as string | null),
        patch.last_scan_status !== undefined ? patch.last_scan_status : (cur.last_scan_status as string | null),
        patch.last_error !== undefined ? patch.last_error : (cur.last_error as string | null),
        now
      );
  }

  public getStatus(): {
    monitoring_active: boolean;
    watchdog_healthy: boolean;
    reconciler_healthy: boolean;
    scan_in_flight: boolean;
    last_successful_scan_at: string | null;
    last_scan_status: string | null;
    last_error: string | null;
    sandbox_dir: string;
  } {
    const row = this.storage.db.prepare('SELECT * FROM system_status WHERE id = 1').get() as Record<string, unknown> | undefined;
    return {
      monitoring_active: Boolean(this.watcherHealthy || this.reconcilerTimer !== null),
      watchdog_healthy: this.watcherHealthy,
      reconciler_healthy: this.reconcilerTimer !== null,
      scan_in_flight: this.scanInFlight,
      last_successful_scan_at: (row?.last_successful_scan_at as string | null) ?? null,
      last_scan_status: (row?.last_scan_status as string | null) ?? null,
      last_error: this.lastError ?? ((row?.last_error as string | null) ?? null),
      sandbox_dir: this.sandboxDir,
    };
  }
}
