'use client';
import { formatDistance, formatDuration, modeLabel, routeProgress } from '@swiftroute/core';
import { Trash2 } from 'lucide-react';
import Link from 'next/link';
import { Empty, PageHeader, ProgressBar } from '@/components/ui';
import { useStore } from '@/lib/store';

export default function HistoryPage() {
  const routes = useStore((s) => s.routes);
  const activeId = useStore((s) => s.activeRouteId);
  const setActive = useStore((s) => s.setActive);
  const del = useStore((s) => s.deleteRoute);
  const sorted = [...routes].sort((a, b) => b.startTime.localeCompare(a.startTime));
  return (
    <>
      <PageHeader title="Routegeschiedenis" subtitle={`${routes.length} routes`} />
      {sorted.length === 0 ? (
        <Empty><p>Nog geen routes.</p><Link href="/routes/new" className="btn-primary">Eerste route maken</Link></Empty>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {sorted.map((r) => {
            const p = routeProgress(r);
            return (
              <li key={r.id} className={`card p-4 ${r.id === activeId ? 'ring-1 ring-neon-500/50' : ''}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <Link href={`/routes/${r.id}`} onClick={() => setActive(r.id)} className="text-lg font-bold hover:text-neon-400">{r.name}</Link>
                    <div className="text-xs text-white/50">
                      {new Date(r.startTime).toLocaleString('nl-NL', { dateStyle: 'medium', timeStyle: 'short' })} · {modeLabel(r.mode)} · {r.status}
                    </div>
                  </div>
                  <button
                    className="text-white/30 hover:text-red-300"
                    aria-label="Verwijderen"
                    onClick={() => confirm(`Route “${r.name}” verwijderen?`) && del(r.id)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                <div className="my-3"><ProgressBar pct={p.progressPct} /></div>
                <div className="grid grid-cols-4 gap-2 text-sm">
                  <div><div className="label">Stops</div>{p.total}</div>
                  <div><div className="label">Afgeleverd</div><span className="text-neon-400">{p.delivered}</span></div>
                  <div><div className="label">Km</div>{r.metrics ? formatDistance(r.metrics.totalDistanceM) : '—'}</div>
                  <div><div className="label">Duur</div>{r.metrics ? formatDuration(r.metrics.totalDurationSec) : '—'}</div>
                </div>
                {r.id !== activeId && <button className="btn-secondary mt-3 w-full py-2 text-sm" onClick={() => setActive(r.id)}>Maak actief</button>}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
