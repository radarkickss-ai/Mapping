'use client';
import { DELIVERY_STATUSES, formatClock, nextStop, routeProgress, statusLabel, type DeliveryStatus, type Stop } from '@swiftroute/core';
import { Check, ChevronRight, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { ExternalNavButtons } from '@/components/ExternalNav';
import { ProofCapture, type ProofValue } from '@/components/ProofCapture';
import { ProofView } from '@/components/ProofView';
import { Empty, ErrorNote, PageHeader, ProgressBar, StatusBadge } from '@/components/ui';
import { useRoute, useStore } from '@/lib/store';

type Filter = 'open' | 'done' | 'failed' | 'all';

export default function DeliveriesPage() {
  const route = useRoute();
  const setStatus = useStore((s) => s.setStatus);
  const reoptimize = useStore((s) => s.reoptimize);
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('open');
  const [proof, setProof] = useState<ProofValue>({});
  const [error, setError] = useState<string | null>(null);
  const onProof = useCallback((v: ProofValue) => setProof(v), []);

  if (!route) return <Empty><p>Geen actieve route.</p><Link className="btn-primary" href="/routes/new">Adressen invoeren</Link></Empty>;
  const p = routeProgress(route);
  const next = nextStop(route);
  const stops = [...route.stops].sort((a, b) => a.sequence - b.sequence).filter((s) =>
    filter === 'all' ? true : filter === 'open' ? ['pending', 'en_route', 'retry'].includes(s.status) : filter === 'done' ? s.status === 'delivered' : ['not_home', 'refused', 'wrong_address'].includes(s.status),
  );
  const current = stops.find((s) => s.id === openId) ?? (filter === 'open' ? next : undefined);

  const mark = async (s: Stop, status: DeliveryStatus) => {
    setError(null);
    const hasProof = proof.photoUri || proof.signatureDataUrl || proof.note || proof.recipientName;
    try {
      await setStatus(route.id, s.id, status, hasProof ? proof : undefined);
      setProof({});
      setOpenId(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader
        title="Leveringen"
        subtitle={`${p.delivered} afgeleverd · ${p.failed} mislukt · ${p.open} open`}
        actions={<button className="btn-secondary" onClick={() => reoptimize(route.id).catch((e) => setError(e.message))}><RefreshCw size={18} /> Herbereken</button>}
      />
      <div className="mb-4"><ProgressBar pct={p.progressPct} failedPct={p.total ? Math.round((p.failed / p.total) * 100) : 0} /></div>
      <ErrorNote error={error} />

      {current && ['pending', 'en_route', 'retry'].includes(current.status) && (
        <div className="card mb-6 space-y-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs uppercase tracking-wide text-white/40">{current.id === next?.id ? 'Huidige bestemming' : 'Geselecteerde stop'} · #{current.sequence}</div>
              <div className="text-2xl font-bold">{current.formattedAddress ?? current.rawAddress}</div>
              <div className="mt-1 flex items-center gap-2 text-sm text-white/60"><StatusBadge status={current.status} /> {current.eta && `ETA ${formatClock(current.eta)}`}</div>
              {current.notes && <div className="mt-2 text-sm text-amber-200">📝 {current.notes}</div>}
            </div>
          </div>
          <button className="btn-primary w-full py-6 text-2xl" onClick={() => mark(current, 'delivered')}><Check size={30} /> AFGELEVERD</button>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(['not_home', 'refused', 'wrong_address', 'retry'] as DeliveryStatus[]).map((s) => (
              <button key={s} className={s === 'retry' ? 'btn-secondary' : 'btn-danger'} onClick={() => mark(current, s)}>{statusLabel(s)}</button>
            ))}
          </div>
          {current.lat !== undefined && <div className="flex flex-wrap gap-2"><ExternalNavButtons dest={{ lat: current.lat, lng: current.lng! }} compact /></div>}
          <details className="rounded-xl bg-white/5 p-3">
            <summary className="cursor-pointer text-sm font-medium text-white/70">Afleverbewijs toevoegen (optioneel)</summary>
            <div className="mt-3"><ProofCapture key={current.id} stopId={current.id} onChange={onProof} /></div>
          </details>
        </div>
      )}

      {current && !['pending', 'en_route', 'retry'].includes(current.status) && (
        <div className="card mb-6 space-y-3 p-5">
          <div className="text-xs uppercase tracking-wide text-white/40">#{current.sequence} · {current.completedAt ? `afgerond om ${formatClock(current.completedAt)}` : ''}</div>
          <div className="text-xl font-bold">{current.formattedAddress ?? current.rawAddress}</div>
          <StatusBadge status={current.status} />
          <ProofView stop={current} />
        </div>
      )}

      <div className="mb-3 flex gap-1 rounded-xl bg-white/5 p-1 text-sm">
        {(['open', 'done', 'failed', 'all'] as Filter[]).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`flex-1 rounded-lg py-2 ${filter === f ? 'bg-neon-500 font-semibold text-ink-900' : 'text-white/60'}`}>
            {f === 'open' ? 'Open' : f === 'done' ? 'Afgeleverd' : f === 'failed' ? 'Mislukt' : 'Alles'}
          </button>
        ))}
      </div>
      <ul className="card divide-y divide-white/5">
        {stops.map((s) => (
          <li key={s.id}>
            <button className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-white/5" onClick={() => setOpenId(s.id)}>
              <span className="w-8 text-center text-lg font-bold">{s.sequence}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate">{s.formattedAddress ?? s.rawAddress}</div>
                <div className="mt-0.5 flex items-center gap-2 text-xs text-white/40">
                  <StatusBadge status={s.status} />
                  {s.completedAt ? `om ${formatClock(s.completedAt)}` : s.eta ? `ETA ${formatClock(s.eta)}` : ''}
                  {s.proof && '📎'}
                </div>
              </div>
              {['not_home', 'refused', 'wrong_address', 'delivered'].includes(s.status) ? (
                <select
                  className="input w-auto py-1 text-xs"
                  value={s.status}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => mark(s, e.target.value as DeliveryStatus)}
                  aria-label="Status wijzigen"
                >
                  {DELIVERY_STATUSES.filter((x) => x !== 'pending' && x !== 'en_route').map((x) => <option key={x} value={x}>{statusLabel(x)}</option>)}
                </select>
              ) : (
                <ChevronRight className="text-white/30" size={18} />
              )}
            </button>
          </li>
        ))}
        {stops.length === 0 && <li className="p-8 text-center text-white/40">Geen stops in deze lijst.</li>}
      </ul>
    </>
  );
}
