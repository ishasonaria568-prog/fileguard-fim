let invPage = 1;

async function loadInventory() {
  const search = document.getElementById('inv-search').value.trim();
  const status = document.getElementById('inv-status').value;
  const [sort_by, sort_dir] = document.getElementById('inv-sort').value.split(':');
  const params = new URLSearchParams({ search, status, sort_by, sort_dir, page: String(invPage), page_size: '25' });
  const res = await fetch('/api/inventory?' + params.toString());
  const data = await res.json();
  const body = document.getElementById('inv-body');

  if (!data.items?.length) {
    body.innerHTML = '<tr><td colspan="8" class="fg-empty">No files found in inventory.</td></tr>';
  } else {
    body.innerHTML = data.items.map((item) => `
      <tr>
        <td>${window.FG.escapeHtml(item.name)}</td>
        <td class="fg-path-cell mono" title="${window.FG.escapeHtml(item.path)}">${window.FG.escapeHtml(item.path)}</td>
        <td>${window.FG.escapeHtml(item.extension || 'file')}</td>
        <td class="tabular">${window.FG.formatBytes(item.size)}</td>
        <td class="mono" title="${window.FG.escapeHtml(item.sha256)}">${window.FG.escapeHtml(window.FG.shortHash(item.sha256))}</td>
        <td>${window.FG.escapeHtml(item.baseline_status)}</td>
        <td class="mono">${window.FG.escapeHtml(window.FG.formatTime(item.modified_at))}</td>
        <td>${item.baseline_status !== 'MATCH' ? `<button class="fg-btn fg-btn-sm" data-auth-path="${window.FG.escapeHtml(item.path)}">Trust</button>` : '—'}</td>
      </tr>`).join('');
  }

  body.querySelectorAll('[data-auth-path]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = btn.getAttribute('data-auth-path');
      const r = await fetch('/api/baseline/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: target, authorized_by: 'local_admin', reason: 'Authorized from Inventory view' }),
      });
      if (r.ok) { window.FG.toast('Trusted baseline updated.'); loadInventory(); }
      else { const d = await r.json(); window.FG.toast(d.error || 'Failed updating baseline.', true); }
    });
  });

  const totalPages = Math.max(1, Math.ceil((data.total || 0) / (data.page_size || 25)));
  const pag = document.getElementById('inv-pagination');
  pag.innerHTML = `
    <span class="tabular">${data.total || 0} files · Page ${invPage} of ${totalPages}</span>
    <button class="fg-btn fg-btn-sm" ${invPage <= 1 ? 'disabled' : ''} id="inv-prev">Prev</button>
    <button class="fg-btn fg-btn-sm" ${invPage >= totalPages ? 'disabled' : ''} id="inv-next">Next</button>`;
  document.getElementById('inv-prev')?.addEventListener('click', () => { invPage -= 1; loadInventory(); });
  document.getElementById('inv-next')?.addEventListener('click', () => { invPage += 1; loadInventory(); });
}

document.getElementById('inv-search')?.addEventListener('input', () => { invPage = 1; loadInventory(); });
document.getElementById('inv-status')?.addEventListener('change', () => { invPage = 1; loadInventory(); });
document.getElementById('inv-sort')?.addEventListener('change', () => { invPage = 1; loadInventory(); });
window.onFileGuardScanDone = loadInventory;
document.addEventListener('DOMContentLoaded', loadInventory);
