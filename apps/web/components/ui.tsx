'use client';
import { STATUS_COLORS, statusLabel, type DeliveryStatus } from '@swiftroute/core';

export function StatusBadge({ status }: { status: DeliveryStatus }) {
  const c = STATUS_COLORS[status];
  return (
    <span className="chip" style={{ background: `${c}22`, color: c, border: `1px solid ${c}55` }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: c }} />
      {statusLabel(status)}
    </span>
  );
}

export function Stat({ label, value, sub, accent }: { label: string; value: React.ReactNode; sub?: React.ReactNode; accent?: boolean }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-white/50">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${accent ? 'text-neon-400' : ''}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-white/40">{sub}</div>}
    </div>
  );
}

export function ProgressBar({ pct, failedPct = 0 }: { pct: number; failedPct?: number }) {
  return (
    <div className="h-3 w-full overflow-hidden rounded-full bg-white/5">
      <div className="flex h-full">
        <div className="h-full bg-gradient-to-r from-neon-600 to-neon-400 transition-all" style={{ width: `${Math.max(0, pct - failedPct)}%` }} />
        <div className="h-full bg-red-500/80 transition-all" style={{ width: `${failedPct}%` }} />
      </div>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-white/50">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="card flex flex-col items-center gap-3 p-10 text-center text-white/60">{children}</div>;
}

export function ErrorNote({ error }: { error?: string | null }) {
  if (!error) return null;
  return <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">{error}</div>;
}
