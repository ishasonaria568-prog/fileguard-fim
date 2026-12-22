import { useEffect, useRef } from 'react';
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  ArcElement,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js';

Chart.register(
  BarController,
  BarElement,
  CategoryScale,
  LinearScale,
  DoughnutController,
  ArcElement,
  Tooltip,
  Legend
);

interface SeverityChartProps {
  breakdown: Record<string, number>;
}

export function SeverityBarChart({ breakdown }: SeverityChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (chartRef.current) chartRef.current.destroy();

    const labels = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];
    const data = labels.map((l) => breakdown[l] || 0);

    chartRef.current = new Chart(canvas, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Alerts',
            data,
            backgroundColor: ['#ef4444', '#fb923c', '#f59e0b', '#38bdf8', '#475569'],
            borderRadius: 4,
            maxBarThickness: 44,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#162138',
            borderColor: '#1e2c47',
            borderWidth: 1,
            titleColor: '#e2e8f0',
            bodyColor: '#cbd5e1',
          },
        },
        scales: {
          x: {
            ticks: { color: '#94a3b8', font: { family: 'JetBrains Mono, monospace', size: 11 } },
            grid: { display: false },
          },
          y: {
            beginAtZero: true,
            ticks: { precision: 0, color: '#94a3b8', font: { family: 'JetBrains Mono, monospace', size: 11 } },
            grid: { color: 'rgba(30, 44, 71, 0.7)' },
          },
        },
      },
    });

    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [breakdown]);

  return (
    <div className="relative h-52 w-full">
      <canvas ref={canvasRef} aria-label="Alert severity distribution chart" />
    </div>
  );
}

interface EventTypeChartProps {
  breakdown: Record<string, number>;
}

export function EventTypeDoughnutChart({ breakdown }: EventTypeChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);

  const entries = Object.entries(breakdown).filter(([, count]) => count > 0);
  const hasData = entries.length > 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !hasData) return;
    if (chartRef.current) chartRef.current.destroy();

    const colorMap: Record<string, string> = {
      CREATED: '#38bdf8',
      MODIFIED: '#f59e0b',
      DELETED: '#ef4444',
      RENAMED: '#a78bfa',
      PERMISSION_CHANGED: '#fb923c',
      DIRECTORY_CREATED: '#2dd4bf',
      DIRECTORY_DELETED: '#f87171',
    };

    chartRef.current = new Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: entries.map(([k]) => k.replace(/_/g, ' ')),
        datasets: [
          {
            data: entries.map(([, v]) => v),
            backgroundColor: entries.map(([k]) => colorMap[k] || '#64748b'),
            borderColor: '#0f172a',
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '64%',
        plugins: {
          legend: {
            position: 'right',
            labels: {
              color: '#cbd5e1',
              boxWidth: 10,
              boxHeight: 10,
              padding: 12,
              font: { family: 'Plus Jakarta Sans, sans-serif', size: 12 },
            },
          },
        },
      },
    });

    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [breakdown, hasData]);

  if (!hasData) {
    return (
      <div className="flex h-52 items-center justify-center text-sm text-slate-400">
        No file change events recorded yet. Modify, add, rename, or delete a file in the monitored sandbox to populate live event analytics.
      </div>
    );
  }

  return (
    <div className="relative h-52 w-full">
      <canvas ref={canvasRef} aria-label="Event type breakdown chart" />
    </div>
  );
}
