import { FormEvent, useEffect, useState } from 'react';
import type { FileGuardConfig, MonitoredPath } from '../types.ts';
import { apiFetch, severityTextClass } from '../utils.ts';

interface SettingsViewProps {
  notify: (msg: string, isError?: boolean) => void;
  onChanged: () => void;
}

export function SettingsView({ notify, onChanged }: SettingsViewProps) {
  const [paths, setPaths] = useState<MonitoredPath[]>([]);
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [newPath, setNewPath] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [config, setConfig] = useState<FileGuardConfig | null>(null);
  const [patternsText, setPatternsText] = useState('');
  const [dirsText, setDirsText] = useState('');

  const loadAll = async () => {
    const [pRes, cRes] = await Promise.all([
      apiFetch<{ items: MonitoredPath[]; workspace_root: string }>('/api/paths'),
      apiFetch<FileGuardConfig>('/api/settings'),
    ]);
    setPaths(pRes.items);
    setWorkspaceRoot(pRes.workspace_root);
    setConfig(cRes);
    setPatternsText(cRes.monitoring.excluded_patterns.join(', '));
    setDirsText(cRes.monitoring.excluded_directories.join(', '));
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const addPath = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/paths', {
        method: 'POST',
        body: JSON.stringify({ path: newPath.trim(), label: newLabel.trim() }),
      });
      setNewPath('');
      setNewLabel('');
      notify('Monitoring path added and initial baseline updated.');
      await loadAll();
      onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not add path', true);
    }
  };

  const togglePath = async (item: MonitoredPath) => {
    try {
      await apiFetch(`/api/paths/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !item.enabled }),
      });
      notify(`${item.label} ${item.enabled ? 'disabled' : 'enabled'}.`);
      await loadAll();
      onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed', true);
    }
  };

  const removePath = async (item: MonitoredPath) => {
    try {
      await apiFetch(`/api/paths/${item.id}`, { method: 'DELETE' });
      notify(`Removed ${item.label}.`);
      await loadAll();
      onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Remove failed', true);
    }
  };

  const saveConfig = async (e: FormEvent) => {
    e.preventDefault();
    if (!config) return;
    try {
      const payload: FileGuardConfig = {
        ...config,
        monitoring: {
          ...config.monitoring,
          excluded_patterns: patternsText.split(',').map((s) => s.trim()).filter(Boolean),
          excluded_directories: dirsText.split(',').map((s) => s.trim()).filter(Boolean),
        },
      };
      await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify(payload) });
      notify('Configuration saved and watchers refreshed.');
      await loadAll();
      onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save settings', true);
    }
  };

  const backupDb = async () => {
    try {
      const res = await apiFetch<{ backup_name: string }>('/api/backup', { method: 'POST' });
      notify(`SQLite backup saved: ${res.backup_name}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Backup failed', true);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-lg border border-[#1e2c47] bg-[#0f172a] p-5">
        <h2 className="text-base font-semibold text-slate-100">Monitored Directories &amp; Files</h2>
        <p className="mt-1 text-xs text-slate-400">
          Live preview paths are safely confined inside <span className="font-mono text-slate-300">{workspaceRoot}</span>. Download the standalone Python package below to monitor any local Windows or Kali Linux directory.
        </p>

        <form onSubmit={addPath} className="mt-4 flex flex-wrap gap-2">
          <input
            type="text"
            required
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            placeholder="Directory or file path inside workspace…"
            className="min-w-[240px] flex-1 rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 font-mono text-xs text-slate-100"
          />
          <input
            type="text"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="Label"
            className="w-48 rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-xs text-slate-100"
          />
          <button
            type="submit"
            className="whitespace-nowrap rounded-md bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
          >
            Add Path
          </button>
        </form>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1e2c47] text-slate-400">
                <th className="px-3 py-2 font-medium">Label</th>
                <th className="px-3 py-2 font-medium">Path</th>
                <th className="px-3 py-2 font-medium">State</th>
                <th className="px-3 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {paths.map((p) => (
                <tr key={p.id} className="border-b border-[#1e2c47]/60 last:border-0">
                  <td className="px-3 py-2.5 font-medium text-slate-200">{p.label}</td>
                  <td className="px-3 py-2.5 font-mono text-slate-400">{p.path}</td>
                  <td className={`px-3 py-2.5 font-medium ${p.enabled ? 'text-emerald-400' : 'text-slate-500'}`}>
                    {p.enabled ? 'Enabled' : 'Disabled'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right">
                    <div className="flex justify-end gap-3">
                      <button type="button" onClick={() => void togglePath(p)} className="text-sky-400 hover:text-sky-300">
                        {p.enabled ? 'Disable' : 'Enable'}
                      </button>
                      <button type="button" onClick={() => void removePath(p)} className="text-red-400 hover:text-red-300">
                        Remove
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {config && (
        <form onSubmit={saveConfig} className="rounded-lg border border-[#1e2c47] bg-[#0f172a] p-5">
          <h2 className="mb-4 text-base font-semibold text-slate-100">Engine, Exclusions, Notifications &amp; Retention</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-xs text-slate-400">
              Reconciliation Interval (seconds)
              <input
                type="number"
                min={10}
                max={86400}
                value={config.monitoring.reconciliation_interval_seconds}
                onChange={(e) => setConfig({ ...config, monitoring: { ...config.monitoring, reconciliation_interval_seconds: Number(e.target.value) } })}
                className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 font-mono text-slate-100"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs text-slate-400">
              Database Retention (days)
              <input
                type="number"
                min={1}
                max={3650}
                value={config.app.retention_days}
                onChange={(e) => setConfig({ ...config, app: { ...config.app, retention_days: Number(e.target.value) } })}
                className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 font-mono text-slate-100"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs text-slate-400">
              Alert Deduplication Window (seconds)
              <input
                type="number"
                min={0}
                max={3600}
                value={config.alerts.dedup_window_seconds}
                onChange={(e) => setConfig({ ...config, alerts: { ...config.alerts, dedup_window_seconds: Number(e.target.value) } })}
                className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 font-mono text-slate-100"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs text-slate-400">
              Minimum Desktop Notification Severity
              <select
                value={config.notifications.min_severity}
                onChange={(e) => setConfig({ ...config, notifications: { ...config.notifications, min_severity: e.target.value as FileGuardConfig['notifications']['min_severity'] } })}
                className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-slate-100"
              >
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
                <option value="CRITICAL">Critical</option>
              </select>
            </label>
            <label className="flex flex-col gap-1.5 text-xs text-slate-400 md:col-span-2">
              Excluded File Patterns (comma-separated)
              <input
                type="text"
                value={patternsText}
                onChange={(e) => setPatternsText(e.target.value)}
                className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 font-mono text-slate-100"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs text-slate-400 md:col-span-2">
              Excluded Directories (comma-separated)
              <input
                type="text"
                value={dirsText}
                onChange={(e) => setDirsText(e.target.value)}
                className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 font-mono text-slate-100"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={config.notifications.desktop_enabled}
                onChange={(e) => setConfig({ ...config, notifications: { ...config.notifications, desktop_enabled: e.target.checked } })}
              />
              Enable OS Desktop Notifications (Windows Toast / Linux notify-send)
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={config.notifications.sound_enabled}
                onChange={(e) => setConfig({ ...config, notifications: { ...config.notifications, sound_enabled: e.target.checked } })}
              />
              Enable Sound Notifications
            </label>
          </div>

          <div className="mt-6 border-t border-[#1e2c47] pt-5">
            <h3 className="mb-3 text-sm font-semibold text-slate-100">Alert Severity Rules</h3>
            <div className="flex flex-col divide-y divide-[#1e2c47]/60">
              {config.alerts.rules.map((rule, idx) => (
                <div key={rule.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                  <label className="flex items-center gap-2.5 text-slate-200">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) => {
                        const rules = [...config.alerts.rules];
                        rules[idx] = { ...rule, enabled: e.target.checked };
                        setConfig({ ...config, alerts: { ...config.alerts, rules } });
                      }}
                    />
                    <span className="font-medium">{rule.name}</span>
                    <span className="font-mono text-slate-400">{rule.path_patterns.slice(0, 3).join(', ')}</span>
                  </label>
                  <select
                    value={rule.severity}
                    onChange={(e) => {
                      const rules = [...config.alerts.rules];
                      rules[idx] = { ...rule, severity: e.target.value as FileGuardConfig['notifications']['min_severity'] };
                      setConfig({ ...config, alerts: { ...config.alerts, rules } });
                    }}
                    className={`rounded border border-[#1e2c47] bg-[#090f1d] px-2.5 py-1 font-semibold ${severityTextClass(rule.severity)}`}
                  >
                    <option value="CRITICAL">CRITICAL</option>
                    <option value="HIGH">HIGH</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="LOW">LOW</option>
                    <option value="INFO">INFO</option>
                  </select>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="submit"
              className="rounded-md bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              Save Configuration
            </button>
            <button
              type="button"
              onClick={() => void backupDb()}
              className="rounded-md border border-[#1e2c47] bg-[#162138] px-4 py-2 text-xs font-medium text-slate-100 hover:border-sky-400"
            >
              Backup SQLite Database
            </button>
          </div>
        </form>
      )}

      <section className="rounded-lg border border-[#1e2c47] bg-[#0f172a] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Standalone Python / Flask Package</h2>
            <p className="mt-1 text-xs text-slate-400">
              Complete cross-platform archive with Watchdog, SQLAlchemy, Chart.js dashboard, pytest suite, Windows PowerShell and Kali Linux Bash installers.
            </p>
          </div>
          <a
            href="/api/download-package"
            download="FileGuard-FIM.zip"
            className="whitespace-nowrap rounded-md bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
          >
            Download FileGuard-FIM.zip
          </a>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-md border border-[#1e2c47] bg-[#090f1d] p-3">
            <div className="text-xs font-medium text-slate-300">Windows 10 / 11 (PowerShell)</div>
            <pre className="mt-1.5 overflow-x-auto font-mono text-[11px] text-slate-400">{`.\\scripts\\install_windows.ps1\n.\\scripts\\start_windows.ps1`}</pre>
          </div>
          <div className="rounded-md border border-[#1e2c47] bg-[#090f1d] p-3">
            <div className="text-xs font-medium text-slate-300">Kali Linux (Bash)</div>
            <pre className="mt-1.5 overflow-x-auto font-mono text-[11px] text-slate-400">{`chmod +x scripts/*.sh\n./scripts/install_linux.sh && ./scripts/start_linux.sh`}</pre>
          </div>
        </div>
      </section>
    </div>
  );
}
