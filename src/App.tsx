import { useCallback, useEffect, useState } from 'react';
import { Bell, Download, FileCode2, LayoutDashboard, RefreshCw, Settings, ShieldAlert, Menu, X } from 'lucide-react';
import { AlertsView } from './components/AlertsView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { EventsView } from './components/EventsView.tsx';
import { InventoryView } from './components/InventoryView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import type { DashboardResponse } from './types.ts';
import { apiFetch } from './utils.ts';

type TabId = 'dashboard' | 'inventory' | 'events' | 'alerts' | 'settings';

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'inventory', label: 'Inventory', icon: FileCode2 },
  { id: 'events', label: 'Events', icon: Bell },
  { id: 'alerts', label: 'Alerts', icon: ShieldAlert },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string; isError: boolean } | null>(null);

  const notify = useCallback((message: string, isError = false) => {
    setToast({ message, isError });
    window.setTimeout(() => {
      setToast((cur) => (cur?.message === message ? null : cur));
    }, 3800);
  }, []);

  const loadDashboard = useCallback(async () => {
    try {
      const data = await apiFetch<DashboardResponse>('/api/dashboard');
      setDashboard(data);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to reach FileGuard backend', true);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const refreshAll = useCallback(() => {
    void loadDashboard();
    setRefreshSignal((s) => s + 1);
  }, [loadDashboard]);

  useEffect(() => {
    void loadDashboard();
    const poll = window.setInterval(() => void loadDashboard(), 10000);
    const stream = new EventSource('/api/stream');
    stream.onmessage = () => {
      void loadDashboard();
      setRefreshSignal((s) => s + 1);
    };
    return () => {
      window.clearInterval(poll);
      stream.close();
    };
  }, [loadDashboard]);

  const runScan = async () => {
    setScanning(true);
    try {
      const res = await apiFetch<{ status: string; files_scanned: number; events_detected: number }>('/api/scan', {
        method: 'POST',
      });
      notify(`Scan ${res.status}: ${res.files_scanned} files checked, ${res.events_detected} change(s) detected.`);
      refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Manual scan failed', true);
    } finally {
      setScanning(false);
    }
  };

  const activeLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Dashboard';

  return (
    <div className="flex min-h-screen bg-[#090f1d] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[#1e2c47] bg-[#0f172a] md:flex">
        <div className="border-b border-[#1e2c47] px-5 py-5">
          <div className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap">
            FileGuard FIM
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3 py-4" aria-label="Main navigation">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#162138] text-sky-400'
                    : 'text-slate-400 hover:bg-[#162138]/60 hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
        <div className="border-t border-[#1e2c47] px-5 py-4 text-xs text-slate-400">
          <div>Developed by Isha Sonaria</div>
          <div className="mt-1 text-[11px] text-slate-500">Copyright 2026</div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex bg-black/60 md:hidden" onClick={() => setMobileMenuOpen(false)}>
          <div className="flex w-64 flex-col border-r border-[#1e2c47] bg-[#0f172a] p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between border-b border-[#1e2c47] pb-3">
              <span className="text-base font-bold text-slate-100">FileGuard FIM</span>
              <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Close menu" className="text-slate-400">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex flex-col gap-1">
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setActiveTab(id);
                    setMobileMenuOpen(false);
                  }}
                  className={`flex items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm font-medium ${
                    activeTab === id ? 'bg-[#162138] text-sky-400' : 'text-slate-300'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </nav>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-[#1e2c47] bg-[#0f172a] px-4 md:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md p-1.5 text-slate-400 hover:bg-[#162138] hover:text-slate-100 md:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="truncate text-sm text-slate-400 whitespace-nowrap">
              <span className="text-slate-300">FileGuard FIM</span>
              <span className="mx-2 text-slate-600">/</span>
              <span className="font-medium text-slate-100">{activeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <a
              href="/api/download-package"
              download="FileGuard-FIM.zip"
              className="hidden sm:inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md border border-[#1e2c47] bg-[#162138] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-sky-400"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download Python ZIP</span>
            </a>
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runScan()}
              className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{scanning ? 'Scanning…' : 'Run Scan'}</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 md:p-6">
          {activeTab === 'dashboard' && (
            <DashboardView
              data={dashboard}
              loading={loading}
              onRefresh={refreshAll}
              notify={notify}
              onNavigateEvents={() => setActiveTab('events')}
            />
          )}
          {activeTab === 'inventory' && (
            <InventoryView refreshSignal={refreshSignal} notify={notify} onChanged={refreshAll} />
          )}
          {activeTab === 'events' && <EventsView refreshSignal={refreshSignal} />}
          {activeTab === 'alerts' && (
            <AlertsView refreshSignal={refreshSignal} notify={notify} onChanged={refreshAll} />
          )}
          {activeTab === 'settings' && <SettingsView notify={notify} onChanged={refreshAll} />}
        </main>
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-sm rounded-md border px-4 py-3 text-xs font-medium shadow-lg ${
            toast.isError
              ? 'border-red-500/70 bg-[#162138] text-red-200'
              : 'border-sky-400/70 bg-[#162138] text-slate-100'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
