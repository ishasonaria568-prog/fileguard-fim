import type { DashboardResponse } from '../types.ts';
import { formatTimestamp, shortHash, statusTextClass } from '../utils.ts';
import { EventTypeDoughnutChart, SeverityBarChart } from './Charts.tsx';
import { SandboxPanel } from './SandboxPanel.tsx';

interface DashboardViewProps {
  data: DashboardResponse | null;
  loading: boolean;
  onRefresh: () => void;
  notify: (msg: string, isError?: boolean) => void;
  onNavigateEvents: () => void;
}

export function DashboardView({
  data,
  loading,
  onRefresh,
  notify,
  onNavigateEvents,
}: DashboardViewProps) {
  if (loading && !data) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, idx) => (
          <div key={idx} className="h-24 animate-pulse rounded-lg border border-[#1e2c47] bg-[#0f172a]" />
        ))}
      </div>
    );
  }

  const s = data?.summary;
  const st = data?.status;

  const primaryKpis = [
    { label: 'Monitored Files', value: s?.total_files ?? 0, tone: 'text-slate-100' },
    { label: 'Total Events', value: s?.total_events ?? 0, tone: 'text-slate-100' },
    { label: 'Open Alerts', value: s?.open_alerts ?? 0, tone: (s?.open_alerts ?? 0) > 0 ? 'text-amber-400' : 'text-slate-100' },
    { label: 'Critical Alerts', value: s?.critical_alerts ?? 0, tone: (s?.critical_alerts ?? 0) > 0 ? 'text-red-400' : 'text-slate-100' },
  ];

  const secondaryKpis = [
    { label: 'Created Files', value: s?.created_files ?? 0 },
    { label: 'Modified Files', value: s?.modified_files ?? 0 },
    { label: 'Deleted Files', value: s?.deleted_files ?? 0 },
    { label: 'Baseline Entries', value: s?.total_baselines ?? 0 },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {primaryKpis.map((item) => (
          <div key={item.label} className="rounded-lg border border-[#1e2c47] bg-[#0f172a] p-5">
            <div className="text-xs font-medium text-slate-400">{item.label}</div>
            <div className={`mt-2 font-mono text-3xl font-semibold tabular-nums ${item.tone}`}>
              {item.value}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {secondaryKpis.map((item) => (
          <div key={item.label} className="rounded-lg border border-[#1e2c47] bg-[#0f172a] px-5 py-4">
            <div className="text-xs text-slate-400">{item.label}</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-200">
              {item.value}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#1e2c47] bg-[#0f172a] px-5 py-3.5 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-slate-400">
          <span>
            Engine:{' '}
            <strong className={st?.monitoring_active ? 'text-emerald-400' : 'text-red-400'}>
              {st?.monitoring_active ? 'Active' : 'Stopped'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Watcher:{' '}
            <strong className={st?.watchdog_healthy ? 'text-emerald-400' : 'text-amber-400'}>
              {st?.watchdog_healthy ? 'Healthy' : 'Inactive'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Reconciler:{' '}
            <strong className={st?.reconciler_healthy ? 'text-emerald-400' : 'text-amber-400'}>
              {st?.reconciler_healthy ? 'Scheduled' : 'Off'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Last Clean Scan:{' '}
            <span className="font-mono text-slate-200">{formatTimestamp(st?.last_successful_scan_at)}</span>
          </span>
        </div>
        {st?.last_error && (
          <div className="text-red-400">Last Error: {st.last_error}</div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-[#1e2c47] bg-[#0f172a] p-5">
          <h2 className="mb-4 text-sm font-semibold text-slate-100">Alert Severity Distribution</h2>
          <SeverityBarChart breakdown={data?.severity_breakdown || {}} />
        </section>
        <section className="rounded-lg border border-[#1e2c47] bg-[#0f172a] p-5">
          <h2 className="mb-4 text-sm font-semibold text-slate-100">Integrity Event Breakdown</h2>
          <EventTypeDoughnutChart breakdown={data?.event_type_breakdown || {}} />
        </section>
      </div>

      <SandboxPanel onActionDone={onRefresh} notify={notify} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <section className="overflow-hidden rounded-lg border border-[#1e2c47] bg-[#0f172a] xl:col-span-3">
          <div className="flex items-center justify-between border-b border-[#1e2c47] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-100">Recent File Activity</h2>
            <button
              type="button"
              onClick={onNavigateEvents}
              className="text-xs font-medium text-sky-400 hover:text-sky-300"
            >
              View All Events
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#1e2c47] text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Event Type</th>
                  <th className="px-4 py-2.5 font-medium">File</th>
                  <th className="px-4 py-2.5 font-medium">Source</th>
                  <th className="px-4 py-2.5 font-medium">SHA-256</th>
                  <th className="px-4 py-2.5 font-medium text-right">Time</th>
                </tr>
              </thead>
              <tbody>
                {(data?.recent_events || []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                      No events persisted yet.
                    </td>
                  </tr>
                ) : (
                  (data?.recent_events || []).map((ev) => (
                    <tr key={ev.event_id} className="border-b border-[#1e2c47]/60 last:border-0 hover:bg-[#162138]">
                      <td className="whitespace-nowrap px-4 py-2.5 font-medium text-slate-200">{ev.event_type}</td>
                      <td className="max-w-[180px] truncate px-4 py-2.5 font-mono text-slate-300" title={ev.file_path}>
                        {ev.file_name}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-slate-400">{ev.source}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-400" title={ev.current_hash || ''}>
                        {shortHash(ev.current_hash, 10)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-slate-400 tabular-nums">
                        {formatTimestamp(ev.timestamp)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-lg border border-[#1e2c47] bg-[#0f172a] xl:col-span-2">
          <div className="border-b border-[#1e2c47] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-100">Scan Health</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#1e2c47] text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Files</th>
                  <th className="px-4 py-2.5 text-right font-medium">Changes</th>
                </tr>
              </thead>
              <tbody>
                {(data?.recent_scans || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                      No scan records yet.
                    </td>
                  </tr>
                ) : (
                  (data?.recent_scans || []).map((sc) => (
                    <tr key={sc.id} className="border-b border-[#1e2c47]/60 last:border-0 hover:bg-[#162138]">
                      <td className="px-4 py-2.5 text-slate-200">{sc.scan_type}</td>
                      <td className={`whitespace-nowrap px-4 py-2.5 font-medium ${statusTextClass(sc.status)}`}>
                        {sc.status}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-300">
                        {sc.files_scanned}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-300">
                        {sc.events_detected}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
