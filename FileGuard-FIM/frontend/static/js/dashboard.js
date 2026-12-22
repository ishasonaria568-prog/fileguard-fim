let severityChart = null;

async function loadDashboard() {
  try {
    const res = await fetch('/api/dashboard');
    const data = await res.json();
    const s = data.summary || {};
    document.getElementById('kpi-files').textContent = s.total_files ?? 0;
    document.getElementById('kpi-events').textContent = s.total_events ?? 0;
    document.getElementById('kpi-open-alerts').textContent = s.open_alerts ?? 0;
    document.getElementById('kpi-critical').textContent = s.critical_alerts ?? 0;
    document.getElementById('kpi-created').textContent = s.created_files ?? 0;
    document.getElementById('kpi-modified').textContent = s.modified_files ?? 0;
    document.getElementById('kpi-deleted').textContent = s.deleted_files ?? 0;

    const statusEl = document.getElementById('kpi-status');
    const active = data.status?.monitoring_active;
    statusEl.textContent = active ? 'Active' : 'Stopped';
    statusEl.className = 'fg-kpi-status ' + (active ? 'fg-ok' : 'fg-critical');

    const scansBody = document.getElementById('recent-scans-body');
    const scans = data.recent_scans || [];
    scansBody.innerHTML = scans.length
      ? scans.map((sc) => `
          <tr>
            <td>${window.FG.escapeHtml(sc.scan_type)}</td>
            <td>${window.FG.escapeHtml(sc.status)}</td>
            <td class="tabular">${sc.files_scanned}</td>
            <td class="tabular">${sc.events_detected}</td>
            <td class="mono">${window.FG.escapeHtml(window.FG.formatTime(sc.finished_at))}</td>
          </tr>`).join('')
      : '<tr><td colspan="5" class="fg-empty">No scans recorded yet.</td></tr>';

    const eventsBody = document.getElementById('recent-events-body');
    const events = data.recent_events || [];
    eventsBody.innerHTML = events.length
      ? events.map((ev) => `
          <tr>
            <td class="mono">${window.FG.escapeHtml(window.FG.formatTime(ev.timestamp))}</td>
            <td>${window.FG.escapeHtml(ev.event_type)}</td>
            <td class="fg-path-cell" title="${window.FG.escapeHtml(ev.file_path)}">${window.FG.escapeHtml(ev.file_name)}</td>
            <td>${window.FG.escapeHtml(ev.source)}</td>
            <td class="mono">${window.FG.escapeHtml(window.FG.shortHash(ev.current_hash))}</td>
          </tr>`).join('')
      : '<tr><td colspan="5" class="fg-empty">No integrity events recorded yet.</td></tr>';

    const sev = data.severity_breakdown || {};
    const labels = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];
    const values = labels.map((l) => sev[l] || 0);
    const canvas = document.getElementById('severityChart');
    if (window.Chart && canvas) {
      if (severityChart) severityChart.destroy();
      severityChart = new window.Chart(canvas, {
        type: 'bar',
        data: {
          labels,
          datasets: [{
            label: 'Alerts',
            data: values,
            backgroundColor: ['#ef4444', '#fb923c', '#f59e0b', '#38bdf8', '#64748b'],
            borderRadius: 4
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(31,45,71,0.5)' } },
            y: { beginAtZero: true, ticks: { precision: 0, color: '#94a3b8' }, grid: { color: 'rgba(31,45,71,0.5)' } }
          }
        }
      });
    }
  } catch (err) {
    window.FG.toast('Failed to load dashboard metrics.', true);
  }
}

window.onFileGuardScanDone = loadDashboard;
document.addEventListener('DOMContentLoaded', loadDashboard);
setInterval(loadDashboard, 10000);
