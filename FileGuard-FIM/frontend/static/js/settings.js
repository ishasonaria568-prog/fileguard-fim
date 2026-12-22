async function loadPaths() {
  const res = await fetch('/api/paths');
  const data = await res.json();
  const body = document.getElementById('paths-body');
  body.innerHTML = data.items?.length
    ? data.items.map((p) => `
        <tr>
          <td>${window.FG.escapeHtml(p.label)}</td>
          <td class="mono">${window.FG.escapeHtml(p.path)}</td>
          <td>${p.enabled ? 'Enabled' : 'Disabled'}</td>
          <td>
            <button class="fg-btn fg-btn-sm" data-toggle-id="${p.id}" data-next="${!p.enabled}">${p.enabled ? 'Disable' : 'Enable'}</button>
            <button class="fg-btn fg-btn-sm" data-del-id="${p.id}">Remove</button>
          </td>
        </tr>`).join('')
    : '<tr><td colspan="4" class="fg-empty">No monitored paths configured yet. Add one above to begin monitoring.</td></tr>';

  body.querySelectorAll('[data-toggle-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-toggle-id');
      const enabled = btn.getAttribute('data-next') === 'true';
      const r = await fetch(`/api/paths/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      if (r.ok) { window.FG.toast('Updated monitoring state.'); loadPaths(); }
    });
  });

  body.querySelectorAll('[data-del-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-del-id');
      const r = await fetch(`/api/paths/${id}`, { method: 'DELETE' });
      if (r.ok) { window.FG.toast('Removed monitored path.'); loadPaths(); }
    });
  });
}

async function loadSettings() {
  const res = await fetch('/api/settings');
  const cfg = await res.json();
  document.getElementById('set-interval').value = cfg.monitoring?.reconciliation_interval_seconds ?? 60;
  document.getElementById('set-retention').value = cfg.app?.retention_days ?? 90;
  document.getElementById('set-dedup').value = cfg.alerts?.dedup_window_seconds ?? 30;
  document.getElementById('set-min-sev').value = cfg.notifications?.min_severity ?? 'MEDIUM';
  document.getElementById('set-patterns').value = (cfg.monitoring?.excluded_patterns || []).join(', ');
  document.getElementById('set-dirs').value = (cfg.monitoring?.excluded_directories || []).join(', ');
  document.getElementById('set-desktop-notif').checked = Boolean(cfg.notifications?.desktop_enabled);
  document.getElementById('set-sound-notif').checked = Boolean(cfg.notifications?.sound_enabled);
}

document.getElementById('add-path-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const path = document.getElementById('new-path-input').value.trim();
  const label = document.getElementById('new-path-label').value.trim();
  const r = await fetch('/api/paths', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, label }),
  });
  const d = await r.json();
  if (r.ok) {
    document.getElementById('new-path-input').value = '';
    document.getElementById('new-path-label').value = '';
    window.FG.toast('Path added and initial baseline scan completed.');
    loadPaths();
  } else {
    window.FG.toast(d.error || 'Could not add path.', true);
  }
});

document.getElementById('settings-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    app: { retention_days: Number(document.getElementById('set-retention').value) },
    monitoring: {
      reconciliation_interval_seconds: Number(document.getElementById('set-interval').value),
      excluded_patterns: document.getElementById('set-patterns').value.split(',').map((s) => s.trim()).filter(Boolean),
      excluded_directories: document.getElementById('set-dirs').value.split(',').map((s) => s.trim()).filter(Boolean),
    },
    alerts: { dedup_window_seconds: Number(document.getElementById('set-dedup').value) },
    notifications: {
      desktop_enabled: document.getElementById('set-desktop-notif').checked,
      sound_enabled: document.getElementById('set-sound-notif').checked,
      min_severity: document.getElementById('set-min-sev').value,
    },
  };
  const r = await fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const d = await r.json();
  if (r.ok) window.FG.toast('Configuration saved.');
  else window.FG.toast(d.error || 'Failed to save configuration.', true);
});

document.getElementById('backup-db-btn')?.addEventListener('click', async () => {
  const r = await fetch('/api/backup', { method: 'POST' });
  const d = await r.json();
  if (r.ok) window.FG.toast(`Backup saved: ${d.backup_path}`);
  else window.FG.toast('Backup failed.', true);
});

document.addEventListener('DOMContentLoaded', () => { loadPaths(); loadSettings(); });
