let evtPage = 1;

async function loadEvents() {
  const search = document.getElementById('evt-search').value.trim();
  const event_type = document.getElementById('evt-type').value;
  const source = document.getElementById('evt-source').value;
  const params = new URLSearchParams({ search, event_type, source, page: String(evtPage), page_size: '50' });
  const res = await fetch('/api/events?' + params.toString());
  const data = await res.json();
  const body = document.getElementById('evt-body');

  body.innerHTML = data.items?.length
    ? data.items.map((ev) => `
        <tr>
          <td class="mono">${window.FG.escapeHtml(ev.event_id)}</td>
          <td>${window.FG.escapeHtml(ev.event_type)}</td>
          <td class="fg-path-cell" title="${window.FG.escapeHtml(ev.file_path)}">${window.FG.escapeHtml(ev.file_name)}</td>
          <td class="mono" title="${window.FG.escapeHtml(ev.previous_hash || '')}">${window.FG.escapeHtml(window.FG.shortHash(ev.previous_hash))}</td>
          <td class="mono" title="${window.FG.escapeHtml(ev.current_hash || '')}">${window.FG.escapeHtml(window.FG.shortHash(ev.current_hash))}</td>
          <td>${window.FG.escapeHtml(ev.source)}</td>
          <td class="mono">${window.FG.escapeHtml(window.FG.formatTime(ev.timestamp))}</td>
        </tr>`).join('')
    : '<tr><td colspan="7" class="fg-empty">No events recorded matching your filters.</td></tr>';

  const totalPages = Math.max(1, Math.ceil((data.total || 0) / (data.page_size || 50)));
  document.getElementById('evt-pagination').innerHTML = `
    <span class="tabular">${data.total || 0} events · Page ${evtPage} of ${totalPages}</span>
    <button class="fg-btn fg-btn-sm" ${evtPage <= 1 ? 'disabled' : ''} id="evt-prev">Prev</button>
    <button class="fg-btn fg-btn-sm" ${evtPage >= totalPages ? 'disabled' : ''} id="evt-next">Next</button>`;
  document.getElementById('evt-prev')?.addEventListener('click', () => { evtPage -= 1; loadEvents(); });
  document.getElementById('evt-next')?.addEventListener('click', () => { evtPage += 1; loadEvents(); });
}

document.getElementById('evt-search')?.addEventListener('input', () => { evtPage = 1; loadEvents(); });
document.getElementById('evt-type')?.addEventListener('change', () => { evtPage = 1; loadEvents(); });
document.getElementById('evt-source')?.addEventListener('change', () => { evtPage = 1; loadEvents(); });
window.onFileGuardScanDone = loadEvents;
document.addEventListener('DOMContentLoaded', loadEvents);
