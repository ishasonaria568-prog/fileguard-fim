import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { FileGuardDatabase } from './server/db.ts';
import { FileGuardEngine } from './server/fimEngine.ts';
import type { FileGuardConfig, Severity } from './server/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const VALID_SEVERITIES = new Set<Severity>(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO']);

function sanitizeSandboxFilename(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const cleaned = input.trim().replace(/^[/\\]+/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) return null;
  const parts = cleaned.split(/[/\\]+/);
  if (parts.some((p) => !p || p === '.' || p === '..')) return null;
  if (!parts.every((p) => /^[a-zA-Z0-9._-]+$/.test(p))) return null;
  return parts.join(path.sep);
}

async function startServer() {
  const storage = new FileGuardDatabase(path.join(__dirname, 'data'));
  const engine = new FileGuardEngine(__dirname, storage);
  await engine.start();

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  // Server-Sent Events stream for real-time updates
  app.get('/api/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);

    const unsubscribe = engine.subscribe((payload) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    });
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      unsubscribe();
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', ...engine.getStatus() });
  });

  app.get('/api/dashboard', (_req, res) => {
    const db = storage.db;
    const count = (sql: string, ...params: Array<string | number>) =>
      ((db.prepare(sql).get(...params) as { cnt: number } | undefined)?.cnt) ?? 0;

    const total_files = count('SELECT COUNT(*) as cnt FROM file_inventory');
    const total_baselines = count('SELECT COUNT(*) as cnt FROM baselines');
    const total_events = count('SELECT COUNT(*) as cnt FROM events');
    const created_files = count("SELECT COUNT(*) as cnt FROM events WHERE event_type = 'CREATED'");
    const modified_files = count("SELECT COUNT(*) as cnt FROM events WHERE event_type = 'MODIFIED'");
    const deleted_files = count("SELECT COUNT(*) as cnt FROM events WHERE event_type = 'DELETED'");
    const renamed_files = count("SELECT COUNT(*) as cnt FROM events WHERE event_type = 'RENAMED'");
    const open_alerts = count("SELECT COUNT(*) as cnt FROM alerts WHERE resolved = 0 AND severity != 'INFO'");
    const critical_alerts = count("SELECT COUNT(*) as cnt FROM alerts WHERE resolved = 0 AND severity = 'CRITICAL'");

    const sevRows = db
      .prepare('SELECT severity, COUNT(*) as cnt FROM alerts GROUP BY severity')
      .all() as Array<{ severity: string; cnt: number }>;
    const severity_breakdown: Record<string, number> = {};
    for (const r of sevRows) severity_breakdown[r.severity] = r.cnt;

    const typeRows = db
      .prepare(
        `SELECT event_type, COUNT(*) as cnt FROM events
         WHERE event_type IN ('CREATED','MODIFIED','DELETED','RENAMED','PERMISSION_CHANGED','DIRECTORY_CREATED','DIRECTORY_DELETED')
         GROUP BY event_type`
      )
      .all() as Array<{ event_type: string; cnt: number }>;
    const event_type_breakdown: Record<string, number> = {};
    for (const r of typeRows) event_type_breakdown[r.event_type] = r.cnt;

    const recent_events = db
      .prepare('SELECT * FROM events ORDER BY timestamp DESC LIMIT 12')
      .all();

    const recent_scans = db
      .prepare('SELECT * FROM scan_history ORDER BY id DESC LIMIT 6')
      .all()
      .map((s) => ({ ...s, complete: Boolean((s as Record<string, unknown>).complete) }));

    res.json({
      summary: {
        total_files,
        total_baselines,
        total_events,
        created_files,
        modified_files,
        deleted_files,
        renamed_files,
        open_alerts,
        critical_alerts,
      },
      severity_breakdown,
      event_type_breakdown,
      status: engine.getStatus(),
      recent_events,
      recent_scans,
      package_available: fs.existsSync(path.join(__dirname, 'dist-archive', 'FileGuard-FIM.zip')),
    });
  });

  app.get('/api/inventory', (req, res) => {
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || 'ALL').toUpperCase();
    const sortByRaw = String(req.query.sort_by || 'name');
    const sortDir = String(req.query.sort_dir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const pageSize = Math.min(200, Math.max(5, Number(req.query.page_size || 25) || 25));

    const sortColumns: Record<string, string> = {
      name: 'name',
      path: 'path',
      extension: 'extension',
      size: 'size',
      baseline_status: 'baseline_status',
      modified_at: 'modified_at',
      last_scanned_at: 'last_scanned_at',
    };
    const sortCol = sortColumns[sortByRaw] || 'name';

    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (search) {
      clauses.push('(name LIKE ? OR path LIKE ? OR sha256 LIKE ?)');
      const pat = `%${search}%`;
      params.push(pat, pat, pat);
    }
    if (status && status !== 'ALL') {
      clauses.push('baseline_status = ?');
      params.push(status);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = ((storage.db.prepare(`SELECT COUNT(*) as cnt FROM file_inventory ${whereSql}`).get(...params) as { cnt: number })?.cnt) ?? 0;
    const rows = storage.db
      .prepare(
        `SELECT f.*, b.sha256 as baseline_sha256, b.authorized_by as baseline_authorized_by, b.version as baseline_version
         FROM file_inventory f
         LEFT JOIN baselines b ON b.path = f.path
         ${whereSql}
         ORDER BY f.${sortCol} ${sortDir}
         LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, (page - 1) * pageSize);

    res.json({ items: rows, total, page, page_size: pageSize });
  });

  app.post('/api/baseline/authorize', async (req, res) => {
    try {
      const targetPath = String(req.body?.path || '').trim();
      const authorizedBy = String(req.body?.authorized_by || 'local_admin').trim().slice(0, 120);
      const reason = String(req.body?.reason || 'Authorized via dashboard').trim().slice(0, 300);
      const result = await engine.authorizeBaselineUpdate(targetPath, authorizedBy, reason);
      res.json({ ok: true, baseline: result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to authorize baseline.' });
    }
  });

  app.get('/api/baseline/audit', (_req, res) => {
    const items = storage.db.prepare('SELECT * FROM baseline_audit ORDER BY id DESC LIMIT 100').all();
    res.json({ items });
  });

  app.get('/api/events', (req, res) => {
    const search = String(req.query.search || '').trim();
    const eventType = String(req.query.event_type || 'ALL').toUpperCase();
    const source = String(req.query.source || 'ALL').toUpperCase();
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const pageSize = Math.min(200, Math.max(5, Number(req.query.page_size || 50) || 50));

    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (search) {
      clauses.push('(file_name LIKE ? OR file_path LIKE ? OR event_id LIKE ?)');
      const pat = `%${search}%`;
      params.push(pat, pat, pat);
    }
    if (eventType && eventType !== 'ALL') {
      clauses.push('event_type = ?');
      params.push(eventType);
    }
    if (source && source !== 'ALL') {
      clauses.push('source = ?');
      params.push(source);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = ((storage.db.prepare(`SELECT COUNT(*) as cnt FROM events ${whereSql}`).get(...params) as { cnt: number })?.cnt) ?? 0;
    const items = storage.db
      .prepare(`SELECT * FROM events ${whereSql} ORDER BY timestamp DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize);

    res.json({ items, total, page, page_size: pageSize });
  });

  app.get('/api/alerts', (req, res) => {
    const search = String(req.query.search || '').trim();
    const severity = String(req.query.severity || 'ALL').toUpperCase();
    const status = String(req.query.status || 'ALL').toUpperCase();
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const pageSize = Math.min(200, Math.max(5, Number(req.query.page_size || 50) || 50));

    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (search) {
      clauses.push('(a.title LIKE ? OR a.file_path LIKE ? OR a.alert_id LIKE ?)');
      const pat = `%${search}%`;
      params.push(pat, pat, pat);
    }
    if (severity && severity !== 'ALL') {
      clauses.push('a.severity = ?');
      params.push(severity);
    }
    if (status === 'OPEN') {
      clauses.push('a.resolved = 0');
    } else if (status === 'ACKNOWLEDGED') {
      clauses.push('a.acknowledged = 1 AND a.resolved = 0');
    } else if (status === 'RESOLVED') {
      clauses.push('a.resolved = 1');
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = ((storage.db.prepare(`SELECT COUNT(*) as cnt FROM alerts a ${whereSql}`).get(...params) as { cnt: number })?.cnt) ?? 0;
    const rows = storage.db
      .prepare(`SELECT a.* FROM alerts a ${whereSql} ORDER BY a.timestamp DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;

    const getEvent = storage.db.prepare('SELECT * FROM events WHERE event_id = ?');
    const getHistory = storage.db.prepare('SELECT action, actor, note, timestamp FROM alert_history WHERE alert_id = ? ORDER BY id ASC');

    const items = rows.map((row) => ({
      ...row,
      acknowledged: Boolean(row.acknowledged),
      resolved: Boolean(row.resolved),
      notification_suppressed: Boolean(row.notification_suppressed),
      event: getEvent.get(row.event_id as string) ?? null,
      history: getHistory.all(row.alert_id as string),
    }));

    res.json({ items, total, page, page_size: pageSize });
  });

  app.post('/api/alerts/:alertId/acknowledge', (req, res) => {
    const alertId = req.params.alertId;
    const existing = storage.db.prepare('SELECT alert_id FROM alerts WHERE alert_id = ?').get(alertId);
    if (!existing) return res.status(404).json({ error: 'Alert not found.' });
    const now = new Date().toISOString();
    const actor = String(req.body?.actor || 'local_admin').trim().slice(0, 120);
    const note = String(req.body?.note || 'Acknowledged via dashboard.').trim().slice(0, 400);
    storage.db
      .prepare('UPDATE alerts SET acknowledged = 1, acknowledged_at = ?, acknowledged_by = ? WHERE alert_id = ?')
      .run(now, actor, alertId);
    storage.db
      .prepare(`INSERT INTO alert_history (alert_id, action, actor, note, timestamp) VALUES (?, 'ACKNOWLEDGED', ?, ?, ?)`)
      .run(alertId, actor, note, now);
    return res.json({ ok: true });
  });

  app.post('/api/alerts/:alertId/resolve', (req, res) => {
    const alertId = req.params.alertId;
    const existing = storage.db.prepare('SELECT alert_id, acknowledged FROM alerts WHERE alert_id = ?').get(alertId) as { alert_id: string; acknowledged: number } | undefined;
    if (!existing) return res.status(404).json({ error: 'Alert not found.' });
    const now = new Date().toISOString();
    const actor = String(req.body?.actor || 'local_admin').trim().slice(0, 120);
    const note = String(req.body?.note || 'Resolved via dashboard.').trim().slice(0, 400);
    storage.db
      .prepare(
        `UPDATE alerts SET
           acknowledged = 1,
           acknowledged_at = COALESCE(acknowledged_at, ?),
           acknowledged_by = COALESCE(acknowledged_by, ?),
           resolved = 1,
           resolved_at = ?,
           resolved_by = ?
         WHERE alert_id = ?`
      )
      .run(now, actor, now, actor, alertId);
    storage.db
      .prepare(`INSERT INTO alert_history (alert_id, action, actor, note, timestamp) VALUES (?, 'RESOLVED', ?, ?, ?)`)
      .run(alertId, actor, note, now);
    return res.json({ ok: true });
  });

  app.post('/api/scan', async (_req, res) => {
    const summary = await engine.runReconciliationScan('MANUAL_RECONCILIATION', 'MANUAL_SCAN');
    res.json(summary);
  });

  app.post('/api/backup', (_req, res) => {
    const backupPath = storage.createBackup();
    res.json({ ok: true, backup_name: path.basename(backupPath) });
  });

  app.get('/api/paths', (_req, res) => {
    const items = storage.db
      .prepare('SELECT * FROM monitored_paths ORDER BY id ASC')
      .all()
      .map((r) => ({
        ...r,
        enabled: Boolean((r as Record<string, unknown>).enabled),
        is_critical: Boolean((r as Record<string, unknown>).is_critical),
        recursive: Boolean((r as Record<string, unknown>).recursive),
      }));
    res.json({ items, workspace_root: engine.workspaceRoot });
  });

  app.post('/api/paths', async (req, res) => {
    const check = engine.validateUserPath(String(req.body?.path || ''));
    if (!check.ok) return res.status(400).json({ error: check.error });
    const label = String(req.body?.label || '').trim().slice(0, 120) || path.basename(check.resolved);
    const isCritical = req.body?.is_critical ? 1 : 0;
    const now = new Date().toISOString();

    const dup = storage.db.prepare('SELECT id FROM monitored_paths WHERE path = ?').get(check.resolved);
    if (dup) return res.status(409).json({ error: 'Path is already monitored.' });

    const info = storage.db
      .prepare(
        `INSERT INTO monitored_paths (path, label, enabled, is_critical, recursive, created_at, updated_at)
         VALUES (?, ?, 1, ?, 1, ?, ?)`
      )
      .run(check.resolved, label, isCritical, now, now);

    engine.restartWatchers();
    await engine.runInitialBaselineScan();
    return res.status(201).json({ ok: true, id: Number(info.lastInsertRowid), path: check.resolved });
  });

  app.patch('/api/paths/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid path ID.' });
    const row = storage.db.prepare('SELECT * FROM monitored_paths WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return res.status(404).json({ error: 'Monitored path not found.' });

    const enabled = req.body?.enabled !== undefined ? (req.body.enabled ? 1 : 0) : (row.enabled as number);
    const isCritical = req.body?.is_critical !== undefined ? (req.body.is_critical ? 1 : 0) : (row.is_critical as number);
    const label = typeof req.body?.label === 'string' && req.body.label.trim() ? req.body.label.trim().slice(0, 120) : (row.label as string);
    storage.db
      .prepare('UPDATE monitored_paths SET enabled = ?, is_critical = ?, label = ?, updated_at = ? WHERE id = ?')
      .run(enabled, isCritical, label, new Date().toISOString(), id);
    engine.restartWatchers();
    return res.json({ ok: true });
  });

  app.delete('/api/paths/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid path ID.' });
    const info = storage.db.prepare('DELETE FROM monitored_paths WHERE id = ?').run(id);
    if (info.changes === 0) return res.status(404).json({ error: 'Monitored path not found.' });
    engine.restartWatchers();
    return res.json({ ok: true });
  });

  app.get('/api/settings', (_req, res) => {
    res.json(engine.config);
  });

  app.put('/api/settings', (req, res) => {
    const body = req.body as Partial<FileGuardConfig>;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'JSON object payload required.' });

    const updated: FileGuardConfig = structuredClone(engine.config);
    if (body.app && body.app.retention_days !== undefined) {
      const days = Number(body.app.retention_days);
      if (!Number.isInteger(days) || days < 1 || days > 3650) {
        return res.status(400).json({ error: 'retention_days must be between 1 and 3650.' });
      }
      updated.app.retention_days = days;
    }
    if (body.monitoring) {
      if (body.monitoring.reconciliation_interval_seconds !== undefined) {
        const sec = Number(body.monitoring.reconciliation_interval_seconds);
        if (!Number.isInteger(sec) || sec < 10 || sec > 86400) {
          return res.status(400).json({ error: 'reconciliation_interval_seconds must be between 10 and 86400.' });
        }
        updated.monitoring.reconciliation_interval_seconds = sec;
      }
      if (Array.isArray(body.monitoring.excluded_patterns)) {
        updated.monitoring.excluded_patterns = body.monitoring.excluded_patterns.map((s) => String(s).trim()).filter(Boolean);
      }
      if (Array.isArray(body.monitoring.excluded_directories)) {
        updated.monitoring.excluded_directories = body.monitoring.excluded_directories.map((s) => String(s).trim()).filter(Boolean);
      }
      if (body.monitoring.enable_realtime_watcher !== undefined) {
        updated.monitoring.enable_realtime_watcher = Boolean(body.monitoring.enable_realtime_watcher);
      }
      if (body.monitoring.enable_periodic_reconciliation !== undefined) {
        updated.monitoring.enable_periodic_reconciliation = Boolean(body.monitoring.enable_periodic_reconciliation);
      }
    }
    if (body.alerts) {
      if (body.alerts.dedup_window_seconds !== undefined) {
        const sec = Number(body.alerts.dedup_window_seconds);
        if (!Number.isInteger(sec) || sec < 0 || sec > 3600) {
          return res.status(400).json({ error: 'dedup_window_seconds must be between 0 and 3600.' });
        }
        updated.alerts.dedup_window_seconds = sec;
      }
      if (Array.isArray(body.alerts.rules)) {
        updated.alerts.rules = body.alerts.rules
          .filter((r) => r && typeof r === 'object' && VALID_SEVERITIES.has(r.severity))
          .map((r) => ({
            id: String(r.id || `rule-${Date.now()}`).slice(0, 64),
            name: String(r.name || 'Custom Rule').slice(0, 120),
            enabled: Boolean(r.enabled),
            event_types: Array.isArray(r.event_types) ? r.event_types.map(String) : [],
            path_patterns: Array.isArray(r.path_patterns) ? r.path_patterns.map(String) : ['*'],
            severity: r.severity,
            description: String(r.description || '').slice(0, 300),
          }));
      }
    }
    if (body.notifications) {
      if (body.notifications.dashboard_enabled !== undefined) updated.notifications.dashboard_enabled = Boolean(body.notifications.dashboard_enabled);
      if (body.notifications.desktop_enabled !== undefined) updated.notifications.desktop_enabled = Boolean(body.notifications.desktop_enabled);
      if (body.notifications.sound_enabled !== undefined) updated.notifications.sound_enabled = Boolean(body.notifications.sound_enabled);
      if (body.notifications.min_severity && VALID_SEVERITIES.has(body.notifications.min_severity)) {
        updated.notifications.min_severity = body.notifications.min_severity;
      }
    }

    engine.config = updated;
    storage.saveConfig(updated);
    engine.restartWatchers();
    engine.startSchedulers();
    return res.json({ ok: true, config: updated });
  });

  // Real filesystem operations strictly confined to monitored_sandbox/ so users can test live FIM detection
  app.get('/api/sandbox/files', (_req, res) => {
    const list: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) list.push(path.relative(engine.sandboxDir, full));
      }
    };
    if (fs.existsSync(engine.sandboxDir)) walk(engine.sandboxDir);
    res.json({ sandbox_dir: engine.sandboxDir, files: list.sort() });
  });

  app.post('/api/sandbox/action', async (req, res) => {
    const action = String(req.body?.action || '').toLowerCase();
    const rel = sanitizeSandboxFilename(req.body?.filename);
    if (!rel) return res.status(400).json({ error: 'Provide a valid filename inside monitored_sandbox/ (no .. or special characters).' });

    const target = path.resolve(engine.sandboxDir, rel);
    if (!target.startsWith(engine.sandboxDir + path.sep)) {
      return res.status(400).json({ error: 'Path must stay strictly inside monitored_sandbox/.' });
    }

    try {
      if (action === 'create') {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const content = String(req.body?.content ?? `Created at ${new Date().toISOString()}\n`);
        fs.writeFileSync(target, content, 'utf-8');
        return res.json({ ok: true, action: 'create', path: target });
      }
      if (action === 'modify') {
        if (!fs.existsSync(target)) return res.status(404).json({ error: 'File does not exist.' });
        const addition = `\n# Updated ${new Date().toISOString()}\n`;
        fs.appendFileSync(target, typeof req.body?.content === 'string' && req.body.content.trim() ? `\n${req.body.content}\n` : addition, 'utf-8');
        return res.json({ ok: true, action: 'modify', path: target });
      }
      if (action === 'rename') {
        if (!fs.existsSync(target)) return res.status(404).json({ error: 'Source file does not exist.' });
        const destRel = sanitizeSandboxFilename(req.body?.new_filename);
        if (!destRel) return res.status(400).json({ error: 'Provide a valid destination filename.' });
        const dest = path.resolve(engine.sandboxDir, destRel);
        if (!dest.startsWith(engine.sandboxDir + path.sep)) {
          return res.status(400).json({ error: 'Destination must stay inside monitored_sandbox/.' });
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.renameSync(target, dest);
        return res.json({ ok: true, action: 'rename', from: target, to: dest });
      }
      if (action === 'delete') {
        if (!fs.existsSync(target)) return res.status(404).json({ error: 'File does not exist.' });
        fs.unlinkSync(target);
        return res.json({ ok: true, action: 'delete', path: target });
      }
      return res.status(400).json({ error: 'Unsupported action. Use create, modify, rename, or delete.' });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Filesystem operation failed.' });
    }
  });

  // Download the real packaged standalone Python/Flask FileGuard-FIM.zip
  app.get('/api/download-package', (_req, res) => {
    const zipPath = path.join(__dirname, 'dist-archive', 'FileGuard-FIM.zip');
    if (!fs.existsSync(zipPath)) {
      return res.status(404).json({ error: 'FileGuard-FIM.zip archive not found.' });
    }
    res.setHeader('Content-Disposition', 'attachment; filename="FileGuard-FIM.zip"');
    res.setHeader('Content-Type', 'application/zip');
    return res.sendFile(zipPath);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`FileGuard FIM server running at http://127.0.0.1:${PORT}`);
  });

  const shutdown = () => {
    engine.stop();
    storage.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start FileGuard FIM server:', err);
  process.exit(1);
});
