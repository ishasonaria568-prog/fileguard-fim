let altPage = 1;

function sevClass(sev) {
  return { CRITICAL: 'fg-critical', HIGH: 'fg-high', MEDIUM: 'fg-medium', LOW: 'fg-low' }[sev] || '';
}

async function loadAlerts() {
  const search = document.getElementById('alt-search').value.trim();
  const severity = document.getElementById('alt-severity').value;
  const status = document.getElementById('alt-status').value;
  const params = new URLSearchParams({ search, severity, status, page: String(altPage), page_size: '50' });
  const res = await fetch('/api/alerts?' + params.toString());
  const data = await res.json();
  const body = document.getElementById('alt-body');

  body.innerHTML = data.items?.length
    ? data.items.map((a) => {
        const st = a.resolved ? 'Resolved' : a.acknowledged ? 'Acknowledged' : 'Open';
        return `
          <tr>
            <td class="mono">${window.FG.escapeHtml(a.alert_id)}</td>
            <td class="${sevClass(a.severity)}"><strong>${window.FG.escapeHtml(a.severity)}</strong></td>
            <td>${window.FG.escapeHtml(a.title)}</td>
            <td class="fg-path-cell mono" title="${window.FG.escapeHtml(a.file_path)}">${window.FG.escapeHtml(a.file_path)}</td>
            <td class="mono">${window.FG.escapeHtml(window.FG.formatTime(a.timestamp))}</td>
            <td>${st}</td>
            <td>
              ${!a.acknowledged && !a.resolved ? `<button class="fg-btn fg-btn-sm" data-ack="${window.FG.escapeHtml(a.alert_id)}">Acknowledge</button>` : ''}
              ${!a.resolved ? `<button class="fg-btn fg-btn-sm" data-res="${window.FG.escapeHtml(a.alert_id)}">Resolve</button>` : '—'}
            </td>
          </tr>`;
      }).join('')
    : '<tr><td colspan="7" class="fg-empty">No alerts match your filters.</td></tr>';

  body.querySelectorAll('[data-ack]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-ack');
      const r = await fetch(`/api/alerts/${encodeURIComponent(id)}/acknowledge`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (r.ok) { window.FG.toast('Alert acknowledged.'); loadAlerts(); }
    });
  });
  body.querySelectorAll('[data-res]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-res');
      const r = await fetch(`/api/alerts/${encodeURIComponent(id)}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (r.ok) { window.FG.toast('Alert resolved.'); loadAlerts(); }
    });
  });

  const totalPages = Math.max(1, Math.ceil((data.total || 0) / (data.page_size || 50)));
  document.getElementById('alt-pagination').innerHTML = `
    <span class="tabular">${data.total || 0} alerts · Page ${altPage} of ${totalPages}</span>
    <button class="fg-btn fg-btn-sm" ${altPage <= 1 ? 'disabled' : ''} id="alt-prev">Prev</button>
    <button class="fg-btn fg-btn-sm" ${altPage >= totalPages ? 'disabled' : ''} id="alt-next">Next</button>`;
  document.getElementById('alt-prev')?.addEventListener('click', () => { altPage -= 1; loadAlerts(); });
  document.getElementById('alt-next')?.addEventListener('click', () => { altPage += 1; loadAlerts(); });
}

document.getElementById('alt-search')?.addEventListener('input', () => { altPage = 1; loadAlerts(); });
document.getElementById('alt-severity')?.addEventListener('change', () => { altPage = 1; loadAlerts(); });
document.getElementById('alt-status')?.addEventListener('change', () => { altPage = 1; loadAlerts(); });
window.onFileGuardScanDone = loadAlerts;
document.addEventListener('DOMContentLoaded', loadAlerts);
