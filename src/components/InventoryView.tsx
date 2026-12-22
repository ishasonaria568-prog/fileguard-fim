import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { BaselineAuditRecord, InventoryItem } from '../types.ts';
import { apiFetch, formatBytes, formatTimestamp, shortHash, statusTextClass } from '../utils.ts';

interface InventoryViewProps {
  refreshSignal: number;
  notify: (msg: string, isError?: boolean) => void;
  onChanged: () => void;
}

export function InventoryView({ refreshSignal, notify, onChanged }: InventoryViewProps) {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [sort, setSort] = useState('name:asc');
  const [selected, setSelected] = useState<InventoryItem | null>(null);
  const [reason, setReason] = useState('Approved configuration update');
  const [actor, setActor] = useState('local_admin');
  const [audit, setAudit] = useState<BaselineAuditRecord[]>([]);
  const [showAudit, setShowAudit] = useState(false);

  const load = useCallback(async () => {
    const [sort_by, sort_dir] = sort.split(':');
    const qs = new URLSearchParams({
      search,
      status,
      sort_by,
      sort_dir,
      page: String(page),
      page_size: '25',
    });
    const res = await apiFetch<{ items: InventoryItem[]; total: number }>(`/api/inventory?${qs.toString()}`);
    setItems(res.items);
    setTotal(res.total);
  }, [search, status, sort, page]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const loadAudit = async () => {
    const res = await apiFetch<{ items: BaselineAuditRecord[] }>('/api/baseline/audit');
    setAudit(res.items);
    setShowAudit(true);
  };

  const authorizeUpdate = async (item: InventoryItem) => {
    try {
      await apiFetch('/api/baseline/authorize', {
        method: 'POST',
        body: JSON.stringify({ path: item.path, authorized_by: actor.trim() || 'local_admin', reason: reason.trim() }),
      });
      notify(`Trusted baseline updated for ${item.name}.`);
      setSelected(null);
      await load();
      onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Baseline authorization failed', true);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / 25));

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
            placeholder="Search filename, path, or SHA-256…"
            className="min-w-[220px] flex-1 rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          />
          <select
            value={status}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value);
            }}
            className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="MATCH">Matches Baseline</option>
            <option value="MODIFIED">Modified</option>
            <option value="NEW">New (Not in Baseline)</option>
            <option value="PERMISSION_CHANGED">Permission Changed</option>
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          >
            <option value="name:asc">Name (A–Z)</option>
            <option value="size:desc">Size (Largest)</option>
            <option value="modified_at:desc">Modified (Newest)</option>
            <option value="last_scanned_at:desc">Last Scanned</option>
          </select>
          <button
            type="button"
            onClick={() => void loadAudit()}
            className="whitespace-nowrap rounded-md border border-[#1e2c47] bg-[#162138] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-sky-400"
          >
            Baseline Audit Log
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1e2c47] text-slate-400">
                <th className="px-3 py-2.5 font-medium">File Name</th>
                <th className="px-3 py-2.5 font-medium">Type</th>
                <th className="px-3 py-2.5 text-right font-medium">Size</th>
                <th className="px-3 py-2.5 font-medium">SHA-256</th>
                <th className="px-3 py-2.5 font-medium">Baseline Status</th>
                <th className="px-3 py-2.5 text-right font-medium">Modified</th>
                <th className="px-3 py-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-slate-400">
                    No files match your filter.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => setSelected(item)}
                    className="cursor-pointer border-b border-[#1e2c47]/60 last:border-0 hover:bg-[#162138]"
                  >
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-100">{item.name}</div>
                      <div className="max-w-[300px] truncate font-mono text-[11px] text-slate-400">{item.path}</div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-400">{item.extension || 'file'}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-300">{formatBytes(item.size)}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-300" title={item.sha256}>{shortHash(item.sha256)}</td>
                    <td className={`px-3 py-2.5 font-medium ${statusTextClass(item.baseline_status)}`}>
                      {item.baseline_status}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-slate-400">
                      {formatTimestamp(item.modified_at)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(item);
                        }}
                        className="text-sky-400 hover:text-sky-300"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex items-center justify-end gap-3 text-xs text-slate-400">
          <span className="tabular-nums">{total} files · Page {page} of {totalPages}</span>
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
          <div className="flex h-full w-full max-w-lg flex-col border-l border-[#1e2c47] bg-[#0f172a] p-6 overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="mb-5 flex items-start justify-between gap-4 border-b border-[#1e2c47] pb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-100">{selected.name}</h3>
                <p className="mt-1 break-all font-mono text-xs text-slate-400">{selected.path}</p>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="rounded p-1 text-slate-400 hover:text-slate-100" aria-label="Close details">
                <X className="h-5 w-5" />
              </button>
            </div>

            <dl className="flex flex-col gap-3 text-xs">
              <div>
                <dt className="text-slate-400">Baseline Status</dt>
                <dd className={`mt-0.5 font-semibold ${statusTextClass(selected.baseline_status)}`}>{selected.baseline_status}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Current SHA-256</dt>
                <dd className="mt-0.5 break-all font-mono text-slate-200">{selected.sha256}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Trusted Baseline SHA-256</dt>
                <dd className="mt-0.5 break-all font-mono text-slate-300">{selected.baseline_sha256 || 'Not yet baselined'}</dd>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-slate-400">File Size</dt>
                  <dd className="mt-0.5 font-mono text-slate-200 tabular-nums">{formatBytes(selected.size)}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Permissions</dt>
                  <dd className="mt-0.5 font-mono text-slate-200">{selected.permissions || '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Modified At</dt>
                  <dd className="mt-0.5 font-mono text-slate-200">{formatTimestamp(selected.modified_at)}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Last Scanned</dt>
                  <dd className="mt-0.5 font-mono text-slate-200">{formatTimestamp(selected.last_scanned_at)}</dd>
                </div>
              </div>
            </dl>

            <div className="mt-6 border-t border-[#1e2c47] pt-5">
              <h4 className="text-xs font-semibold text-slate-200">Authorize Baseline Update</h4>
              <p className="mt-1 text-xs text-slate-400">
                FileGuard FIM never replaces a trusted baseline automatically. Explicitly authorize this file hash if the change is expected.
              </p>
              <div className="mt-3 flex flex-col gap-2.5">
                <input
                  type="text"
                  value={actor}
                  onChange={(e) => setActor(e.target.value)}
                  placeholder="Authorized by"
                  className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-xs text-slate-100"
                />
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Reason for baseline authorization"
                  className="rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 text-xs text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => void authorizeUpdate(selected)}
                  className="rounded-md bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                >
                  Authorize Current Hash as Trusted Baseline
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showAudit && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4" onClick={() => setShowAudit(false)}>
          <div className="max-h-[80vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-[#1e2c47] bg-[#0f172a] p-6" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between border-b border-[#1e2c47] pb-3">
              <h3 className="text-base font-semibold text-slate-100">Baseline Authorization Audit Log</h3>
              <button type="button" onClick={() => setShowAudit(false)} className="text-slate-400 hover:text-slate-100" aria-label="Close audit log">
                <X className="h-5 w-5" />
              </button>
            </div>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#1e2c47] text-slate-400">
                  <th className="px-2 py-2 font-medium">Action</th>
                  <th className="px-2 py-2 font-medium">Path</th>
                  <th className="px-2 py-2 font-medium">New Hash</th>
                  <th className="px-2 py-2 font-medium">Authorized By</th>
                  <th className="px-2 py-2 text-right font-medium">Time</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((a) => (
                  <tr key={a.id} className="border-b border-[#1e2c47]/60 last:border-0">
                    <td className="px-2 py-2 text-slate-200">{a.action}</td>
                    <td className="max-w-[200px] truncate px-2 py-2 font-mono text-slate-400" title={a.path}>{a.path}</td>
                    <td className="px-2 py-2 font-mono text-slate-300">{shortHash(a.new_hash, 10)}</td>
                    <td className="px-2 py-2 text-slate-300">{a.authorized_by}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-right font-mono text-slate-400">{formatTimestamp(a.timestamp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
