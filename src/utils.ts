export function shortHash(hash: string | null | undefined, length = 12): string {
  if (!hash) return '—';
  return `${hash.slice(0, length)}…`;
}

export function formatBytes(bytes: number | null | undefined): string {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function severityTextClass(sev: string): string {
  switch (sev.toUpperCase()) {
    case 'CRITICAL':
      return 'text-red-400';
    case 'HIGH':
      return 'text-orange-400';
    case 'MEDIUM':
      return 'text-amber-400';
    case 'LOW':
      return 'text-sky-400';
    default:
      return 'text-slate-400';
  }
}

export function statusTextClass(status: string): string {
  switch (status.toUpperCase()) {
    case 'MATCH':
    case 'COMPLETED':
      return 'text-emerald-400';
    case 'MODIFIED':
    case 'PERMISSION_CHANGED':
    case 'COMPLETED_WITH_ERRORS':
      return 'text-amber-400';
    case 'INCOMPLETE':
    case 'DELETED':
      return 'text-red-400';
    case 'NEW':
      return 'text-sky-400';
    default:
      return 'text-slate-300';
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}
