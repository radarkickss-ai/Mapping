'use client';
import {
  formatClock, formatDistance, formatDuration, modeLabel, parseAddressLine, translations, type OptimizationMode, type Route, type Stop,
} from '@swiftroute/core';
import { ArrowDown, ArrowUp, CircleAlert, Lock, Navigation, PackageCheck, Plus, RefreshCw, Sparkles, Trash2, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { useStore } from '@/lib/store';
import { Map } from './Map';
import { StopCard } from './StopCard';
import { Empty, ErrorNote, PageHeader, Stat, StatusBadge } from './ui';

function FixAddress({ route, stop }: { route: Route; stop: Stop }) {
  const regeocode = useStore((s) => s.regeocodeStop);
  const del = useStore((s) => s.deleteStop);
  const [value, setValue] = useState(stop.formattedAddress ?? stop.rawAddress);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await regeocode(route.id, stop.id, { ...parseAddressLine(value), notes: stop.notes });
        } finally {
          setBusy(false);
        }
      }}
    >
      <input className="input flex-1 py-2 text-sm" value={value} onChange={(e) => setValue(e.target.value)} />
      <button className="btn-secondary py-2 text-sm" disabled={busy}>{busy ? '…' : 'Opnieuw zoeken'}</button>
      <button type="button" className="btn-danger py-2 text-sm" onClick={() => del(route.id, stop.id)}><Trash2 size={14} /></button>
    </form>
  );
}

export function RouteDetail({ route }: { route?: Route }) {
  const optimize = useStore((s) => s.optimize);
  const reoptimize = useStore((s) => s.reoptimize);
  const reorder = useStore((s) => s.reorderStop);
  const editStop = useStore((s) => s.editStop);
  const deleteStop = useStore((s) => s.deleteStop);
  const addStop = useStore((s) => s.addStopToRoute);
  const busy = useStore((s) => s.busy);
  const setMode = useStore((s) => s.setRouteMode);
  const [selected, setSelected] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [newAddress, setNewAddress] = useState('');
  const onSelect = useCallback((s: Stop) => setSelected(s.id), []);

  if (!route) {
    return (
      <Empty>
        <p>Geen route geselecteerd.</p>
        <Link href="/routes/new" className="btn-primary">Adressen invoeren</Link>
      </Empty>
    );
  }
  const stops = [...route.stops].sort((a, b) => a.sequence - b.sequence);
  const problems = stops.filter((s) => s.geocodeStatus === 'failed' || s.geocodeStatus === 'ambiguous');
  const selectedStop = stops.find((s) => s.id === selected);
  const inProgress = route.status === 'active';
  const m = route.metrics, c = route.comparison;

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader
        title={route.name}
        subtitle={`${stops.length} stops · ${modeLabel(route.mode)}${route.start ? ` · start ${route.start.label}` : ''}`}
        actions={
          m && (
            <>
              <Link href="/deliveries" className="btn-secondary"><PackageCheck size={18} /> Leveringen</Link>
              <Link href="/navigate" className="btn-primary"><Navigation size={18} /> Start navigatie</Link>
            </>
          )
        }
      />

      {problems.length > 0 && (
        <div className="card mb-6 border-amber-500/30 p-4">
          <div className="mb-3 flex items-center gap-2 font-semibold text-amber-300">
            <CircleAlert size={18} /> {problems.length} adres(sen) controleren vóór de route wordt berekend
          </div>
          <ul className="space-y-3">
            {problems.map((s) => (
              <li key={s.id}>
                <div className="mb-1 text-xs text-white/50">
                  {s.geocodeError ? 'Geocoder was niet bereikbaar — probeer opnieuw' : s.geocodeStatus === 'failed' ? 'Niet gevonden' : 'Onzeker resultaat — controleer'}: “{s.rawAddress}”
                </div>
                <FixAddress route={route} stop={s} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card mb-6 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="grid flex-1 grid-cols-3 gap-1 rounded-xl bg-white/5 p-1 text-sm">
            {(['fastest', 'shortest', 'smart'] as OptimizationMode[]).map((mode) => (
              <button key={mode} title={translations.nl.modeDescription[mode]} onClick={() => setMode(route.id, mode)} className={`rounded-lg py-2 ${route.mode === mode ? 'bg-neon-500 font-semibold text-ink-900' : 'text-white/60'}`}>
                {modeLabel(mode)}
              </button>
            ))}
          </div>
          {inProgress ? (
            <button className="btn-primary" disabled={!!busy} onClick={() => run(() => reoptimize(route.id))}><RefreshCw size={18} /> Herbereken resterende route</button>
          ) : (
            <button className="btn-primary" disabled={!!busy || stops.length === 0} onClick={() => run(() => optimize(route.id, route.mode))}><Sparkles size={18} /> Optimaliseer route</button>
          )}
        </div>
        <p className="mt-2 text-xs text-white/40">{translations.nl.modeDescription[route.mode]} Berekening gebeurt server-side met echte rijroutes.</p>
        <div className="mt-3"><ErrorNote error={error} /></div>
      </div>

      {m && (
        <div className="mb-6 space-y-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            <Stat label="Totale afstand" value={formatDistance(m.totalDistanceM)} />
            <Stat label="Rijtijd" value={formatDuration(m.totalDriveSec)} />
            <Stat label="Totale bezorgtijd" value={formatDuration(m.totalDurationSec)} sub={`incl. ${formatDuration(m.totalServiceSec)} aan de deur${m.totalBreakSec ? `, ${formatDuration(m.totalBreakSec)} pauze` : ''}`} />
            <Stat label="Eindtijd" value={formatClock(m.endTime)} />
            <Stat label="Stops" value={m.stopCount} />
            <Stat label="Tijdwinst" value={c && c.savedSec > 0 ? formatDuration(c.savedSec) : '—'} sub={c ? `${c.savedPct}% t.o.v. invoervolgorde` : undefined} accent />
            <Stat label="Km bespaard" value={c && c.savedM > 0 ? formatDistance(c.savedM) : '—'} accent />
          </div>
          {c && (
            <div className="card overflow-x-auto p-4">
              <table className="w-full text-sm">
                <thead className="text-left text-white/40"><tr><th className="py-1">Vergelijking</th><th>Afstand</th><th>Rijtijd</th><th>Totaal</th><th>Eindtijd</th><th>Te laat</th></tr></thead>
                <tbody>
                  <tr className="border-t border-white/5"><td className="py-2 text-white/60">Oorspronkelijke volgorde</td><td>{formatDistance(c.original.totalDistanceM)}</td><td>{formatDuration(c.original.totalDriveSec)}</td><td>{formatDuration(c.original.totalDurationSec)}</td><td>{formatClock(c.original.endTime)}</td><td>{c.original.lateStops}</td></tr>
                  <tr className="border-t border-white/5 font-semibold text-neon-400"><td className="py-2">Geoptimaliseerd</td><td>{formatDistance(c.optimized.totalDistanceM)}</td><td>{formatDuration(c.optimized.totalDriveSec)}</td><td>{formatDuration(c.optimized.totalDurationSec)}</td><td>{formatClock(c.optimized.endTime)}</td><td>{c.optimized.lateStops}</td></tr>
                </tbody>
              </table>
            </div>
          )}
          {route.warnings.length > 0 && (
            <ul className="space-y-1.5">
              {route.warnings.map((w, i) => (
                <li key={i} className={`flex items-start gap-2 rounded-xl px-3 py-2 text-sm ${w.code.startsWith('mock') ? 'bg-amber-500/10 text-amber-200' : 'bg-white/5 text-white/70'}`}>
                  <TriangleAlert size={16} className="mt-0.5 shrink-0" /> {w.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
        <div className="space-y-4">
          <Map route={route} selectedStopId={selected} onSelectStop={onSelect} className="h-[480px] w-full overflow-hidden rounded-2xl" />
          {selectedStop && <StopCard route={route} stop={selectedStop} onClose={() => setSelected(undefined)} />}
        </div>
        <div className="card flex max-h-[720px] flex-col overflow-hidden">
          <form
            className="flex gap-2 border-b border-white/5 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newAddress.trim()) return;
              void run(() => addStop(route.id, parseAddressLine(newAddress)));
              setNewAddress('');
            }}
          >
            <input className="input py-2 text-sm" placeholder="Levering toevoegen…" value={newAddress} onChange={(e) => setNewAddress(e.target.value)} />
            <button className="btn-primary px-3 py-2"><Plus size={18} /></button>
          </form>
          <ul className="flex-1 divide-y divide-white/5 overflow-y-auto">
            {stops.map((s, i) => (
              <li key={s.id} className={`flex items-center gap-3 px-3 py-2.5 ${s.id === selected ? 'bg-white/5' : ''}`}>
                <button onClick={() => setSelected(s.id)} className="w-8 shrink-0 text-center text-lg font-bold text-white/80">{s.sequence}</button>
                <button onClick={() => setSelected(s.id)} className="min-w-0 flex-1 text-left">
                  <div className="truncate text-sm">{s.formattedAddress ?? s.rawAddress}</div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-white/40">
                    <StatusBadge status={s.status} />
                    {s.eta && <span>ETA {formatClock(s.eta)}</span>}
                    {s.locked && <Lock size={12} className="text-neon-400" />}
                    {s.geocodeStatus === 'failed' && <span className="text-red-300">geen locatie</span>}
                  </div>
                </button>
                <div className="flex flex-col">
                  <button disabled={i === 0} onClick={() => reorder(route.id, s.id, s.sequence - 1)} className="text-white/40 hover:text-white disabled:opacity-20" aria-label="Omhoog"><ArrowUp size={14} /></button>
                  <button disabled={i === stops.length - 1} onClick={() => reorder(route.id, s.id, s.sequence + 1)} className="text-white/40 hover:text-white disabled:opacity-20" aria-label="Omlaag"><ArrowDown size={14} /></button>
                </div>
                <button onClick={() => deleteStop(route.id, s.id)} className="text-white/30 hover:text-red-300" aria-label="Verwijderen"><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
          <p className="border-t border-white/5 p-3 text-xs text-white/40">Vastgezette stops (🔒) worden direct na de huidige bestemming bezocht, in hun huidige volgorde. Zet stops vast via de kaart.</p>
        </div>
      </div>
    </>
  );
}
