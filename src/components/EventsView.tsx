import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { FimEvent } from '../types.ts';
import { apiFetch, formatBytes, formatTimestamp, shortHash } from '../utils.ts';

interface EventsViewProps {
  refreshSignal: number;
}

export function EventsView({ refreshSignal }: EventsViewProps) {
  const [items, setItems] = useState<FimEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [eventType, setEventType] = useState('ALL');
  const [source, setSource] = useState('ALL');
  const [selected, setSelected] = useState<FimEvent | null>(null);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({
      search,
      event_type: eventType,
      source,
      page: String(page),
      page_size: '50',
    });
    const res = await apiFetch<{ items: FimEvent[]; total: number }>(`/api/events?${qs.toString()}`);
    setItems(res.items);
    setTotal(res.total);
  }, [search, eventType, source, page]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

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
            placeholder="Search file name, path, or event ID…"
            className="min-w-[220px] flex-1 rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          />
          <select
            value={eventType}
            onChange={(e) => {
              setPage(1);
              setEventType(e.target.value);
            }}
            className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          >
            <option value="ALL">All Event Types</option>
            <option value="CREATED">Created</option>
            <option value="MODIFIED">Modified</option>
            <option value="DELETED">Deleted</option>
            <option value="RENAMED">Renamed</option>
            <option value="PERMISSION_CHANGED">Permission Changed</option>
            <option value="DIRECTORY_CREATED">Directory Created</option>
            <option value="DIRECTORY_DELETED">Directory Deleted</option>
            <option value="BASELINE_CREATED">Baseline Created</option>
            <option value="SCAN_COMPLETED">Scan Completed</option>
            <option value="RECOVERY_SCAN_COMPLETED">Recovery Scan Completed</option>
          </select>
          <select
            value={source}
            onChange={(e) => {
              setPage(1);
              setSource(e.target.value);
            }}
            className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          >
            <option value="ALL">All Sources</option>
            <option value="WATCHDOG">Watchdog</option>
            <option value="RECONCILIATION">Reconciliation</option>
            <option value="RECOVERY_SCAN">Recovery Scan</option>
            <option value="MANUAL_SCAN">Manual Scan</option>
            <option value="SCANNER">Scanner</option>
            <option value="SYSTEM">System</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1e2c47] text-slate-400">
                <th className="px-3 py-2.5 font-medium">Event ID</th>
                <th className="px-3 py-2.5 font-medium">Type</th>
                <th className="px-3 py-2.5 font-medium">File</th>
                <th className="px-3 py-2.5 font-medium">Previous SHA-256</th>
                <th className="px-3 py-2.5 font-medium">Current SHA-256</th>
                <th className="px-3 py-2.5 font-medium">Source</th>
                <th className="px-3 py-2.5 text-right font-medium">Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-slate-400">
                    No integrity events match your filter.
                  </td>
                </tr>
              ) : (
                items.map((ev) => (
                  <tr
                    key={ev.event_id}
                    onClick={() => setSelected(ev)}
                    className="cursor-pointer border-b border-[#1e2c47]/60 last:border-0 hover:bg-[#162138]"
                  >
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-400">{ev.event_id}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-100">{ev.event_type}</td>
                    <td className="max-w-[240px] truncate px-3 py-2.5 font-mono text-slate-300" title={ev.file_path}>
                      {ev.file_name}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-400" title={ev.previous_hash || ''}>
                      {shortHash(ev.previous_hash, 10)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-300" title={ev.current_hash || ''}>
                      {shortHash(ev.current_hash, 10)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-400">{ev.source}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-slate-400">
                      {formatTimestamp(ev.timestamp)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex items-center justify-end gap-3 text-xs text-slate-400">
          <span className="tabular-nums">{total} events · Page {page} of {totalPages}</span>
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
          <div className="h-full w-full max-w-lg overflow-y-auto border-l border-[#1e2c47] bg-[#0f172a] p-6" onClick={(e) => e.stopPropagation()}>
            <div className="mb-5 flex items-start justify-between gap-4 border-b border-[#1e2c47] pb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-100">{selected.event_type}</h3>
                <p className="mt-1 font-mono text-xs text-slate-400">{selected.event_id}</p>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="text-slate-400 hover:text-slate-100" aria-label="Close event details">
                <X className="h-5 w-5" />
              </button>
            </div>
            <dl className="flex flex-col gap-3 text-xs">
              <div>
                <dt className="text-slate-400">File Path</dt>
                <dd className="mt-0.5 break-all font-mono text-slate-200">{selected.file_path}</dd>
              </div>
              {selected.previous_path && (
                <div>
                  <dt className="text-slate-400">Previous Path</dt>
                  <dd className="mt-0.5 break-all font-mono text-slate-300">{selected.previous_path}</dd>
                </div>
              )}
              <div>
                <dt className="text-slate-400">Previous SHA-256</dt>
                <dd className="mt-0.5 break-all font-mono text-slate-300">{selected.previous_hash || '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Current SHA-256</dt>
                <dd className="mt-0.5 break-all font-mono text-slate-200">{selected.current_hash || '—'}</dd>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-slate-400">Source</dt>
                  <dd className="mt-0.5 text-slate-200">{selected.source}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Verification</dt>
                  <dd className="mt-0.5 text-emerald-400">{selected.verification_status}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">File Size</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-slate-200">{formatBytes(selected.file_size)}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Timestamp</dt>
                  <dd className="mt-0.5 font-mono text-slate-200">{formatTimestamp(selected.timestamp)}</dd>
                </div>
              </div>
              <div>
                <dt className="text-slate-400">Details</dt>
                <dd className="mt-0.5 text-slate-300">{selected.details || '—'}</dd>
              </div>
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}
