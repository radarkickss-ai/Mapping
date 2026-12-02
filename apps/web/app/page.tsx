'use client';
import { aggregateStats, formatClock, formatDistance, formatDuration, modeLabel, nextStop, routeProgress } from '@swiftroute/core';
import { ListPlus, Navigation, PackageCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Map } from '@/components/Map';
import { Empty, PageHeader, ProgressBar, Stat, StatusBadge } from '@/components/ui';
import { useRoute, useStore } from '@/lib/store';

export default function Dashboard() {
  const route = useRoute();
  const routes = useStore((s) => s.routes);
  const [now, setNow] = useState(() => new Date());
  const [period, setPeriod] = useState<'day' | 'week' | 'month'>('day');
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);
  const p = route ? routeProgress(route, now) : null;
  const next = route ? nextStop(route) : undefined;
  const stats = useMemo(() => aggregateStats(routes, period).slice(-8).reverse(), [routes, period]);

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={route ? `${route.name} · ${modeLabel(route.mode)}` : 'Geen actieve route'}
        actions={
          <>
            <Link href="/routes/new" className="btn-secondary"><ListPlus size={18} /> Nieuwe route</Link>
            {route?.metrics && <Link href="/navigate" className="btn-primary"><Navigation size={18} /> Navigeren</Link>}
          </>
        }
      />
      {!route || !p ? (
        <Empty>
          <p>Nog geen route. Plak of importeer je adressen om te beginnen.</p>
          <Link href="/routes/new" className="btn-primary"><ListPlus size={18} /> Adressen invoeren</Link>
        </Empty>
      ) : (
        <div className="space-y-6">
          <div className="card p-5">
            <div className="mb-3 flex items-end justify-between">
              <div>
                <div className="text-sm text-white/50">Voortgang</div>
                <div className="text-4xl font-extrabold text-neon-400">{p.progressPct}%</div>
              </div>
              <div className="text-right text-sm text-white/60">
                {p.delivered + p.failed} van {p.total} afgehandeld
                <br />
                Verwachte eindtijd <b className="text-white">{p.expectedEnd ? formatClock(p.expectedEnd) : '—'}</b>
              </div>
            </div>
            <ProgressBar pct={p.progressPct} failedPct={p.total ? Math.round((p.failed / p.total) * 100) : 0} />
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Stat label="Totaal pakketten" value={p.total} />
            <Stat label="Afgeleverd" value={p.delivered} accent />
            <Stat label="Openstaand" value={p.open} />
            <Stat label="Mislukt" value={p.failed} />
            <Stat label="Gem. per levering" value={p.avgSecPerDelivery ? formatDuration(p.avgSecPerDelivery) : '—'} sub="gemeten tempo" />
            <Stat label="Gereden km (planning)" value={formatDistance(p.drivenDistanceM)} />
            <Stat label="Resterende km" value={formatDistance(p.remainingDistanceM)} />
            <Stat label="Totale rijtijd" value={formatDuration(p.totalDriveSec)} />
            <Stat label="Resterende tijd" value={formatDuration(p.remainingSec)} />
            <Stat label="Totale werktijd" value={route.metrics ? formatDuration(route.metrics.totalDurationSec) : '—'} />
          </div>
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2"><Map route={route} /></div>
            <div className="card p-5">
              <div className="label">Volgende bestemming</div>
              {next ? (
                <>
                  <div className="mt-1 text-xl font-bold">#{next.sequence} {next.formattedAddress}</div>
                  <div className="mt-2 flex items-center gap-2 text-sm text-white/60">
                    <StatusBadge status={next.status} /> {next.eta && `ETA ${formatClock(next.eta)}`}
                  </div>
                  <Link href="/deliveries" className="btn-primary mt-5 w-full"><PackageCheck size={18} /> Naar leveringen</Link>
                </>
              ) : (
                <p className="mt-2 text-white/60">Alle stops zijn afgehandeld. 🎉</p>
              )}
            </div>
          </div>
        </div>
      )}
      <div className="card mt-6 p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold">Statistieken</h2>
          <div className="flex gap-1 rounded-xl bg-white/5 p-1 text-sm">
            {(['day', 'week', 'month'] as const).map((g) => (
              <button key={g} onClick={() => setPeriod(g)} className={`rounded-lg px-3 py-1 ${period === g ? 'bg-neon-500 font-semibold text-ink-900' : 'text-white/60'}`}>
                {g === 'day' ? 'Dag' : g === 'week' ? 'Week' : 'Maand'}
              </button>
            ))}
          </div>
        </div>
        {stats.length === 0 ? (
          <p className="text-sm text-white/50">Nog geen gegevens.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-white/40">
                <tr><th className="py-2">Periode</th><th>Routes</th><th>Stops</th><th>Afgeleverd</th><th>Mislukt</th><th>Succes</th><th>Km</th><th>Rijtijd</th></tr>
              </thead>
              <tbody>
                {stats.map((s) => (
                  <tr key={s.period} className="border-t border-white/5">
                    <td className="py-2 font-medium">{s.period}</td><td>{s.routes}</td><td>{s.stops}</td><td className="text-neon-400">{s.delivered}</td><td className="text-red-300">{s.failed}</td>
                    <td>{s.successRate}%</td><td>{formatDistance(s.distanceM)}</td><td>{formatDuration(s.driveSec)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
