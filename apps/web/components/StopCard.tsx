'use client';
import { formatClock, formatDistance, haversineM, type Route, type Stop } from '@swiftroute/core';
import { Lock, LockOpen, X } from 'lucide-react';
import { useStore } from '@/lib/store';
import { ExternalNavButtons } from './ExternalNav';
import { StatusBadge } from './ui';

/** Informatiekaart bij het selecteren van een stop op de kaart. */
export function StopCard({ route, stop, me, onClose }: { route: Route; stop: Stop; me?: { lat: number; lng: number } | null; onClose: () => void }) {
  const editStop = useStore((s) => s.editStop);
  const dist = me && stop.lat !== undefined ? haversineM(me, { lat: stop.lat, lng: stop.lng! }) : undefined;
  return (
    <div className="card relative p-4">
      <button onClick={onClose} className="absolute right-3 top-3 text-white/40 hover:text-white" aria-label="Sluiten">
        <X size={18} />
      </button>
      <div className="flex items-center gap-2 text-sm text-white/50">
        Stop <span className="text-lg font-bold text-white">#{stop.sequence}</span> <StatusBadge status={stop.status} />
        {stop.locked && <span className="chip bg-white/10 text-white/70"><Lock size={11} /> vastgezet</span>}
      </div>
      <div className="mt-2 text-lg font-semibold">{stop.formattedAddress ?? stop.rawAddress}</div>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
        <div><dt className="label">Geschatte aankomst</dt><dd>{stop.eta ? formatClock(stop.eta) : '—'}</dd></div>
        <div><dt className="label">Afstand (hemelsbreed)</dt><dd>{dist !== undefined ? formatDistance(dist) : '—'}</dd></div>
        {(stop.timeWindowStart || stop.timeWindowEnd) && (
          <div><dt className="label">Tijdvenster</dt><dd>{stop.timeWindowStart ?? '…'}–{stop.timeWindowEnd ?? '…'}</dd></div>
        )}
        {stop.completedAt && <div><dt className="label">Afgerond</dt><dd>{formatClock(stop.completedAt)}</dd></div>}
      </dl>
      {stop.notes && <p className="mt-3 rounded-lg bg-white/5 p-2 text-sm text-white/80">📝 {stop.notes}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {stop.lat !== undefined && <ExternalNavButtons dest={{ lat: stop.lat, lng: stop.lng! }} compact />}
        <button className="btn-secondary py-2 text-sm" onClick={() => editStop(route.id, stop.id, { locked: !stop.locked })}>
          {stop.locked ? <><LockOpen size={16} /> Ontgrendel</> : <><Lock size={16} /> Zet vast</>}
        </button>
      </div>
    </div>
  );
}
