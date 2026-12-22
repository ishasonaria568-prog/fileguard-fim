import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { FimAlert } from '../types.ts';
import { apiFetch, formatTimestamp, severityTextClass } from '../utils.ts';

interface AlertsViewProps {
  refreshSignal: number;
  notify: (msg: string, isError?: boolean) => void;
  onChanged: () => void;
}

export function AlertsView({ refreshSignal, notify, onChanged }: AlertsViewProps) {
  const [items, setItems] = useState<FimAlert[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [severity, setSeverity] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [selected, setSelected] = useState<FimAlert | null>(null);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({
      search,
      severity,
      status,
      page: String(page),
      page_size: '50',
    });
    const res = await apiFetch<{ items: FimAlert[]; total: number }>(`/api/alerts?${qs.toString()}`);
    setItems(res.items);
    setTotal(res.total);
  }, [search, severity, status, page]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const act = async (alertId: string, action: 'acknowledge' | 'resolve') => {
    try {
      await apiFetch(`/api/alerts/${encodeURIComponent(alertId)}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ actor: 'local_admin' }),
      });
      notify(`Alert ${action === 'acknowledge' ? 'acknowledged' : 'resolved'}.`);
      setSelected(null);
      await load();
      onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Action failed', true);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / 50));

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-lg border border-[#1e2c47] bg-[#0f172a] p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            placeholder="Search alert title, filename, or ID…"
            className="min-w-[220px] flex-1 rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          />
          <select
            value={severity}
            onChange={(e) => {
              setPage(1);
              setSeverity(e.target.value);
            }}
            className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          >
            <option value="ALL">All Severities</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
            <option value="INFO">Info</option>
          </select>
          <select
            value={status}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value);
            }}
            className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="OPEN">Open</option>
            <option value="ACKNOWLEDGED">Acknowledged</option>
            <option value="RESOLVED">Resolved</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1e2c47] text-slate-400">
                <th className="px-3 py-2.5 font-medium">Severity</th>
                <th className="px-3 py-2.5 font-medium">Alert Title</th>
                <th className="px-3 py-2.5 font-medium">Event ID</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 text-right font-medium">Timestamp</th>
                <th className="px-3 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-10 text-center text-slate-400">
                    No alerts match your filters.
                  </td>
                </tr>
              ) : (
                items.map((a) => {
                  const statusLabel = a.resolved ? 'Resolved' : a.acknowledged ? 'Acknowledged' : 'Open';
                  return (
                    <tr
                      key={a.alert_id}
                      onClick={() => setSelected(a)}
                      className="cursor-pointer border-b border-[#1e2c47]/60 last:border-0 hover:bg-[#162138]"
                    >
                      <td className={`whitespace-nowrap px-3 py-2.5 font-semibold ${severityTextClass(a.severity)}`}>
                        {a.severity}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-100">{a.title}</div>
                        <div className="max-w-[300px] truncate font-mono text-[11px] text-slate-400">
                          {a.file_path}
                          {a.notification_suppressed && a.severity !== 'INFO' ? ' · Deduplicated' : ''}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-400">{a.event_id}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-300">{statusLabel}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-slate-400">
                        {formatTimestamp(a.timestamp)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex justify-end gap-2">
                          {!a.acknowledged && !a.resolved && (
                            <button
                              type="button"
                              onClick={() => void act(a.alert_id, 'acknowledge')}
                              className="text-sky-400 hover:text-sky-300"
                            >
                              Acknowledge
                            </button>
                          )}
                          {!a.resolved && (
                            <button
                              type="button"
                              onClick={() => void act(a.alert_id, 'resolve')}
                              className="text-emerald-400 hover:text-emerald-300"
                            >
                              Resolve
                            </button>
                          )}
                          {a.resolved && <span className="text-slate-500">Closed</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex items-center justify-end gap-3 text-xs text-slate-400">
          <span className="tabular-nums">{total} alerts · Page {page} of {totalPages}</span>
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="rounded border border-[#1e2c47] bg-[#162138] px-3 py-1 text-slate-200 disabled:opacity-40"
          >
            Prev
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="rounded border border-[#1e2c47] bg-[#162138] px-3 py-1 text-slate-200 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </section>

      {selected && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/60" onClick={() => setSelected(null)}>
          <div className="flex h-full w-full max-w-lg flex-col overflow-y-auto border-l border-[#1e2c47] bg-[#0f172a] p-6" onClick={(e) => e.stopPropagation()}>
            <div className="mb-5 flex items-start justify-between gap-4 border-b border-[#1e2c47] pb-4">
              <div>
                <div className={`text-xs font-semibold ${severityTextClass(selected.severity)}`}>{selected.severity}</div>
                <h3 className="mt-1 text-base font-semibold text-slate-100">{selected.title}</h3>
                <p className="mt-1 font-mono text-xs text-slate-400">{selected.alert_id}</p>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="text-slate-400 hover:text-slate-100" aria-label="Close alert details">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-col gap-4 text-xs">
              <p className="text-slate-300">{selected.description}</p>
              <div>
                <div className="text-slate-400">File Path</div>
                <div className="mt-0.5 break-all font-mono text-slate-200">{selected.file_path}</div>
              </div>
              {selected.event && (
                <div className="border-t border-[#1e2c47] pt-4">
                  <h4 className="mb-2 font-semibold text-slate-200">Associated Event ({selected.event.event_id})</h4>
                  <div className="text-slate-400">Type: <span className="text-slate-200">{selected.event.event_type}</span> · Source: <span className="text-slate-200">{selected.event.source}</span></div>
                  <div className="mt-2 text-slate-400">Previous SHA-256</div>
                  <div className="break-all font-mono text-slate-300">{selected.event.previous_hash || '—'}</div>
                  <div className="mt-2 text-slate-400">Current SHA-256</div>
                  <div className="break-all font-mono text-slate-200">{selected.event.current_hash || '—'}</div>
                </div>
              )}
              <div className="border-t border-[#1e2c47] pt-4">
                <h4 className="mb-2 font-semibold text-slate-200">Alert History</h4>
                <ul className="flex flex-col gap-2">
                  {selected.history.map((h, i) => (
                    <li key={i} className="text-slate-300">
                      <span className="font-medium text-slate-100">{h.action}</span> · {h.actor} ·{' '}
                      <span className="font-mono text-slate-400">{formatTimestamp(h.timestamp)}</span>
                      <div className="text-slate-400">{h.note}</div>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex gap-2 border-t border-[#1e2c47] pt-4">
                {!selected.acknowledged && !selected.resolved && (
                  <button
                    type="button"
                    onClick={() => void act(selected.alert_id, 'acknowledge')}
                    className="rounded-md border border-[#1e2c47] bg-[#162138] px-4 py-2 font-medium text-sky-300 hover:border-sky-400"
                  >
                    Acknowledge
                  </button>
                )}
                {!selected.resolved && (
                  <button
                    type="button"
                    onClick={() => void act(selected.alert_id, 'resolve')}
                    className="rounded-md bg-emerald-500 px-4 py-2 font-semibold text-slate-950 hover:bg-emerald-400"
                  >
                    Resolve Alert
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
