import { useEffect, useState } from 'react';
import { apiFetch } from '../utils.ts';

interface SandboxPanelProps {
  onActionDone: () => void;
  notify: (msg: string, isError?: boolean) => void;
}

export function SandboxPanel({ onActionDone, notify }: SandboxPanelProps) {
  const [files, setFiles] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState('');
  const [newFilename, setNewFilename] = useState('audit_probe.conf');
  const [renameTarget, setRenameTarget] = useState('renamed_probe.conf');
  const [content, setContent] = useState('integrity_check=active');
  const [busy, setBusy] = useState(false);

  const loadFiles = async () => {
    try {
      const res = await apiFetch<{ files: string[] }>('/api/sandbox/files');
      setFiles(res.files);
      if (!selectedFile && res.files.length > 0) {
        setSelectedFile(res.files[0]);
      }
    } catch {
      // ignore transient
    }
  };

  useEffect(() => {
    void loadFiles();
  }, []);

  const runAction = async (payload: Record<string, string>, label: string) => {
    setBusy(true);
    try {
      await apiFetch('/api/sandbox/action', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      notify(`${label} executed on real disk. Watcher will classify the event shortly.`);
      await loadFiles();
      setTimeout(onActionDone, 700);
      setTimeout(onActionDone, 2200);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Action failed', true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-lg border border-[#1e2c47] bg-[#0f172a] p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Live Filesystem Test Console</h2>
          <p className="mt-1 text-xs text-slate-400">
            Executes real file operations strictly inside <span className="font-mono text-slate-300">monitored_sandbox/</span> to verify watcher detection, SHA-256 hashing, rename correlation, and alerts.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-3">
          <div className="text-xs font-medium text-slate-400">Create New File</div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={newFilename}
              onChange={(e) => setNewFilename(e.target.value)}
              placeholder="filename.conf"
              className="min-w-0 flex-1 rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
            />
            <button
              type="button"
              disabled={busy || !newFilename.trim()}
              onClick={() => runAction({ action: 'create', filename: newFilename.trim(), content }, 'Create file')}
              className="whitespace-nowrap rounded-md border border-[#1e2c47] bg-[#162138] px-4 py-2 text-xs font-medium text-slate-100 transition-colors hover:border-sky-400 disabled:opacity-50"
            >
              Create File
            </button>
          </div>
          <input
            type="text"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Content to write or append"
            className="w-full rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 font-mono text-xs text-slate-300 focus:border-sky-400 focus:outline-none"
          />
        </div>

        <div className="flex flex-col gap-3">
          <div className="text-xs font-medium text-slate-400">Modify, Rename, or Delete Existing File</div>
          <select
            value={selectedFile}
            onChange={(e) => setSelectedFile(e.target.value)}
            className="w-full rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          >
            {files.length === 0 && <option value="">No files in sandbox</option>}
            {files.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !selectedFile}
              onClick={() => runAction({ action: 'modify', filename: selectedFile, content }, 'Modify file')}
              className="whitespace-nowrap rounded-md border border-[#1e2c47] bg-[#162138] px-3 py-2 text-xs font-medium text-amber-300 transition-colors hover:border-amber-400 disabled:opacity-50"
            >
              Modify
            </button>
            <input
              type="text"
              value={renameTarget}
              onChange={(e) => setRenameTarget(e.target.value)}
              placeholder="new_name.conf"
              className="min-w-[140px] flex-1 rounded-md border border-[#1e2c47] bg-[#090f1d] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
            />
            <button
              type="button"
              disabled={busy || !selectedFile || !renameTarget.trim()}
              onClick={() => runAction({ action: 'rename', filename: selectedFile, new_filename: renameTarget.trim() }, 'Rename file')}
              className="whitespace-nowrap rounded-md border border-[#1e2c47] bg-[#162138] px-3 py-2 text-xs font-medium text-sky-300 transition-colors hover:border-sky-400 disabled:opacity-50"
            >
              Rename
            </button>
            <button
              type="button"
              disabled={busy || !selectedFile}
              onClick={() => runAction({ action: 'delete', filename: selectedFile }, 'Delete file')}
              className="whitespace-nowrap rounded-md border border-[#1e2c47] bg-[#162138] px-3 py-2 text-xs font-medium text-red-300 transition-colors hover:border-red-400 disabled:opacity-50"
            >
              Delete
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
