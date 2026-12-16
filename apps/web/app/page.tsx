'use client';
import {
  formatClock, formatDistance, formatDuration, FINAL_STATUSES, nextStop, parseAddressLine, routeProgress, splitAddressText,
  type LatLng, type ParsedAddress, type Route, type Stop,
} from '@swiftroute/core';
import {
  Bot, Camera, ChevronUp, FileSpreadsheet, History, LayoutDashboard, Locate, Menu, Navigation, PackageCheck, Plus, RefreshCw, Settings, Sparkles, Trash2, User, X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';
import { ExternalNavButtons } from '@/components/ExternalNav';
import { Map } from '@/components/Map';
import { StatusBadge } from '@/components/ui';
import { useRoute, useStore } from '@/lib/store';

type Sheet = 'peek' | 'half' | 'full';
const SHEET_HEIGHT: Record<Sheet, string> = { peek: '148px', half: '46dvh', full: '86dvh' };

const MENU = [
  { href: '/dashboard', label: 'Dashboard & statistieken', icon: LayoutDashboard },
  { href: '/deliveries', label: 'Leveringen', icon: PackageCheck },
  { href: '/routes/new', label: 'Lijst plakken, Excel of foto', icon: FileSpreadsheet },
  { href: '/assistant', label: 'Smart Delivery AI', icon: Bot },
  { href: '/history', label: 'Routegeschiedenis', icon: History },
  { href: '/settings', label: 'Instellingen', icon: Settings },
  { href: '/account', label: 'Account', icon: User },
];

/** Moet de route (opnieuw) geoptimaliseerd worden? Bijv. na het toevoegen van adressen. */
function needsOptimize(route?: Route): boolean {
  if (!route) return false;
  const open = route.stops.filter((s) => !FINAL_STATUSES.includes(s.status) && s.geocodeStatus !== 'failed');
  if (!open.length) return false;
  return !route.metrics || open.some((s) => !s.eta);
}

/**
 * Hoofdscherm, opgezet zoals Google Maps / Waze: kaart over het hele scherm, zoekbalk bovenin
 * om adressen snel achter elkaar toe te voegen, en een onderpaneel met de stops en één grote actieknop.
 */
export default function MapHome() {
  const router = useRouter();
  const route = useRoute();
  const settings = useStore((s) => s.settings);
  const busy = useStore((s) => s.busy);
  const { newRoute, addStopToRoute, importAddresses, optimize, deleteStop, setActive } = useStore.getState();
  const [sheet, setSheet] = useState<Sheet>('peek');
  const [menu, setMenu] = useState(false);
  const [me, setMe] = useState<LatLng | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | undefined>();
  const [focus, setFocus] = useState<{ lat: number; lng: number; key: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const drag = useRef<{ y: number; h: number } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  // Eigen positie (blauwe stip) — alleen opvragen, geen route aanpassen.
  useEffect(() => {
    if (!('geolocation' in navigator)) return;
    const id = navigator.geolocation.watchPosition((p) => setMe({ lat: p.coords.latitude, lng: p.coords.longitude }), () => {}, { enableHighAccuracy: false, maximumAge: 30000 });
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  const flash = (msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2200);
  };

  /** Actieve route, of een nieuwe als er nog geen is (of de vorige klaar is). Start = huidige positie. */
  const ensureRoute = useCallback((): Route => {
    const current = useStore.getState().routes.find((r) => r.id === useStore.getState().activeRouteId);
    if (current && !['completed', 'archived'].includes(current.status)) return current;
    const start = me ? { label: 'Mijn locatie', lat: me.lat, lng: me.lng } : settings.defaultStart;
    return newRoute({ start, startTime: new Date().toISOString() });
  }, [me, newRoute, settings.defaultStart]);

  const near = route?.start ?? (me ? { ...me, label: '' } : undefined) ?? settings.defaultStart;

  const addOne = async (a: ParsedAddress, label: string) => {
    setError(null);
    const r = ensureRoute();
    try {
      await addStopToRoute(r.id, a);
      const added = useStore.getState().routes.find((x) => x.id === r.id)?.stops.at(-1);
      if (added?.geocodeStatus === 'failed') setError(`"${label}" niet gevonden — kies een suggestie of controleer het adres.`);
      else flash(`✓ ${label} toegevoegd`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const addMany = async (lines: string[]) => {
    setError(null);
    const r = ensureRoute();
    const parsed = splitAddressText(lines.join('\n')).map((l) => parseAddressLine(l));
    try {
      const { failed } = await importAddresses(r.id, parsed);
      flash(`✓ ${parsed.length - failed} adressen toegevoegd${failed ? `, ${failed} niet gevonden` : ''}`);
      setSheet('half');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const stops = useMemo(() => (route ? [...route.stops].sort((a, b) => a.sequence - b.sequence) : []), [route]);
  const openStops = stops.filter((s) => !FINAL_STATUSES.includes(s.status));
  const failed = stops.filter((s) => s.geocodeStatus === 'failed');
  const stale = needsOptimize(route);
  const next = route ? nextStop(route) : undefined;
  const p = route ? routeProgress(route) : undefined;
  const selectedStop = stops.find((s) => s.id === selected);
  const onSelectStop = useCallback((s: Stop) => {
    setSelected(s.id);
    setSheet((x) => (x === 'peek' ? 'half' : x));
  }, []);

  // Onderpaneel slepen (zoals Google Maps): omhoog = meer stops, omlaag = meer kaart.
  const onPointerDown = (e: React.PointerEvent) => {
    drag.current = { y: e.clientY, h: sheetRef.current?.getBoundingClientRect().height ?? 0 };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const dy = e.clientY - drag.current.y;
    drag.current = null;
    if (Math.abs(dy) < 8) return setSheet((s) => (s === 'peek' ? 'half' : s === 'half' ? 'full' : 'peek'));
    const order: Sheet[] = ['peek', 'half', 'full'];
    const i = order.indexOf(sheet);
    setSheet(order[Math.max(0, Math.min(2, i + (dy < 0 ? 1 : -1) * (Math.abs(dy) > 220 ? 2 : 1)))]);
  };

  return (
    <div className="sr-map-home fixed inset-0 overflow-hidden bg-ink-900" style={{ ['--sheet-h' as string]: SHEET_HEIGHT[sheet] }}>
      <Map
        route={route}
        me={me}
        selectedStopId={selected}
        onSelectStop={onSelectStop}
        focus={focus}
        padding={{ top: 80, bottom: 160 }}
        className="absolute inset-0 h-full w-full"
      />

      {/* Zoekbalk */}
      <div className="absolute inset-x-3 top-[max(12px,env(safe-area-inset-top))] z-[1000] mx-auto max-w-xl space-y-2 lg:left-4 lg:right-auto lg:w-[420px]">
        <AddressAutocomplete
          floating
          near={near}
          placeholder={stops.length ? 'Volgend adres toevoegen…' : 'Adres toevoegen…'}
          onSelect={addOne}
          onPasteLines={addMany}
          leading={
            <button type="button" onClick={() => setMenu(true)} className="pl-3 text-white/70" aria-label="Menu">
              <Menu size={22} />
            </button>
          }
        />
        {busy && <div className="w-fit rounded-full border border-neon-500/30 bg-navy-900/95 px-3 py-1.5 text-sm text-neon-400 shadow-lg"><span className="mr-2 inline-block h-2 w-2 animate-pulse rounded-full bg-neon-400" />{busy}</div>}
        {toast && <div className="w-fit rounded-full bg-neon-500 px-3 py-1.5 text-sm font-semibold text-ink-900 shadow-lg">{toast}</div>}
        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-950/90 px-3 py-2 text-sm text-red-200">
            <span className="flex-1">{error}</span>
            <button onClick={() => setError(null)} aria-label="Sluiten"><X size={16} /></button>
          </div>
        )}
      </div>

      {/* Naar mijn locatie */}
      {me && (
        <button
          onClick={() => setFocus({ ...me, key: String(Date.now()) })}
          className="absolute right-3 z-[900] rounded-full border border-white/10 bg-navy-900/95 p-3 text-white shadow-xl transition-all lg:bottom-6"
          style={{ bottom: `calc(${SHEET_HEIGHT[sheet]} + 12px)` }}
          aria-label="Mijn locatie"
        >
          <Locate size={20} />
        </button>
      )}

      {/* Onderpaneel (mobiel) / zijpaneel (desktop) */}
      <div
        ref={sheetRef}
        className="absolute inset-x-0 bottom-0 z-[950] flex flex-col rounded-t-3xl border-t border-white/10 bg-navy-950/97 shadow-[0_-12px_40px_rgba(0,0,0,0.5)] backdrop-blur transition-[height] duration-200 lg:bottom-4 lg:left-4 lg:right-auto lg:top-24 lg:!h-auto lg:w-[420px] lg:rounded-3xl lg:border"
        style={{ height: SHEET_HEIGHT[sheet] }}
      >
        <div className="cursor-grab touch-none px-4 pb-2 pt-2 lg:cursor-default" onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
          <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-white/20 lg:hidden" />
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="truncate text-lg font-bold">
                {stops.length ? `${openStops.length} stop${openStops.length === 1 ? '' : 's'}` : 'Nog geen adressen'}
                {p && p.delivered > 0 && <span className="ml-2 text-sm font-medium text-neon-400">{p.delivered} afgeleverd</span>}
              </div>
              <div className="truncate text-sm text-white/50">
                {!stops.length
                  ? 'Typ een adres hierboven — of plak een hele lijst.'
                  : route?.metrics && !stale
                    ? `${formatDistance(route.metrics.totalDistanceM)} · ${formatDuration(route.metrics.totalDurationSec)} · klaar ±${formatClock(route.metrics.endTime)}`
                    : 'Volgorde nog niet geoptimaliseerd'}
              </div>
            </div>
            <ChevronUp size={20} className={`text-white/40 transition lg:hidden ${sheet === 'full' ? 'rotate-180' : ''}`} />
          </div>
        </div>

        {/* Grote actieknop */}
        {stops.length > 0 && (
          <div className="flex gap-2 px-4 pb-3">
            {stale ? (
              <button className="btn-primary flex-1 py-3.5 text-base" disabled={!!busy} onClick={() => run(() => optimize(route!.id, route!.mode))}>
                <Sparkles size={20} /> {busy ? 'Bezig…' : `Optimaliseer route (${openStops.length})`}
              </button>
            ) : next ? (
              <>
                <button className="btn-primary flex-1 py-3.5 text-base" onClick={() => router.push('/navigate')}>
                  <Navigation size={20} /> Start
                </button>
                <Link href="/deliveries" className="btn-secondary px-4" aria-label="Leveringen"><PackageCheck size={20} /></Link>
                <button className="btn-secondary px-4" disabled={!!busy} onClick={() => run(() => useStore.getState().reoptimize(route!.id, me ?? undefined))} aria-label="Herbereken">
                  <RefreshCw size={20} />
                </button>
              </>
            ) : (
              <div className="flex-1 rounded-xl bg-neon-500/10 py-3 text-center font-semibold text-neon-400">🎉 Alle stops afgehandeld</div>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto overscroll-contain px-2 pb-[env(safe-area-inset-bottom)]">
          {failed.length > 0 && (
            <div className="mx-2 mb-2 rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
              {failed.length} adres(sen) niet gevonden — tik erop om te verbeteren.
            </div>
          )}
          {selectedStop && (
            <div className="mx-2 mb-2 space-y-2 rounded-2xl border border-white/10 bg-white/5 p-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-white/40">Stop #{selectedStop.sequence}{selectedStop.eta ? ` · ETA ${formatClock(selectedStop.eta)}` : ''}</div>
                  <div className="font-semibold">{selectedStop.formattedAddress ?? selectedStop.rawAddress}</div>
                </div>
                <button onClick={() => setSelected(undefined)} className="text-white/40" aria-label="Sluiten"><X size={18} /></button>
              </div>
              {selectedStop.geocodeStatus === 'failed' ? (
                <AddressAutocomplete
                  defaultValue={selectedStop.rawAddress}
                  clearOnSelect={false}
                  near={near}
                  placeholder="Verbeter het adres…"
                  submitLabel="Zoek"
                  onSelect={(a) => run(() => useStore.getState().regeocodeStop(route!.id, selectedStop.id, { ...a, notes: selectedStop.notes }))}
                />
              ) : (
                <div className="flex flex-wrap gap-2">
                  {selectedStop.lat !== undefined && <ExternalNavButtons dest={{ lat: selectedStop.lat, lng: selectedStop.lng! }} compact />}
                </div>
              )}
            </div>
          )}
          <ul>
            {stops.map((s) => (
              <li key={s.id} className={`flex items-center gap-3 rounded-xl px-2 py-2.5 ${s.id === selected ? 'bg-white/5' : ''}`}>
                <button
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  onClick={() => {
                    setSelected(s.id);
                    if (s.lat !== undefined) setFocus({ lat: s.lat, lng: s.lng!, key: `${s.id}:${Date.now()}` });
                  }}
                >
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${s.geocodeStatus === 'failed' ? 'bg-red-500/20 text-red-300' : s.status === 'delivered' ? 'bg-neon-500/20 text-neon-400' : 'bg-white/10'}`}>
                    {s.geocodeStatus === 'failed' ? '!' : s.geocodeStatus === 'pending' ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-neon-400" /> : s.sequence}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{s.formattedAddress ?? s.rawAddress}</span>
                    <span className="flex items-center gap-2 text-xs text-white/40">
                      {s.status !== 'pending' && <StatusBadge status={s.status} />}
                      {s.eta && !FINAL_STATUSES.includes(s.status) && `ETA ${formatClock(s.eta)}`}
                      {s.notes && `📝 ${s.notes}`}
                    </span>
                  </span>
                </button>
                <button onClick={() => deleteStop(route!.id, s.id)} className="p-1 text-white/25 hover:text-red-300" aria-label={`Verwijder ${s.formattedAddress ?? s.rawAddress}`}>
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-2 gap-2 p-2">
            <Link href="/routes/new" className="btn-secondary py-2.5 text-sm"><FileSpreadsheet size={16} /> Lijst / Excel</Link>
            <Link href="/routes/new?tab=scan" className="btn-secondary py-2.5 text-sm"><Camera size={16} /> Foto scannen</Link>
          </div>
          {route && stops.length > 0 && (
            <div className="p-2 pb-6">
              <button
                className="w-full py-2 text-center text-xs text-white/40 underline"
                onClick={() => {
                  if (confirm('Nieuwe, lege route beginnen? De huidige blijft bewaard in de geschiedenis.')) setActive(undefined);
                }}
              >
                <Plus size={12} className="mr-1 inline" /> Nieuwe route beginnen
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Menu */}
      {menu && (
        <div className="fixed inset-0 z-[1200] flex" onClick={() => setMenu(false)}>
          <nav className="h-full w-72 bg-navy-950 p-5 pt-[max(20px,env(safe-area-inset-top))] shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-6 text-xl font-extrabold">SwiftRoute <span className="text-neon-400">AI</span></div>
            {MENU.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} className="flex items-center gap-3 rounded-xl px-3 py-3 text-white/80 hover:bg-white/5">
                <Icon size={20} /> {label}
              </Link>
            ))}
          </nav>
          <div className="flex-1 bg-black/50" />
        </div>
      )}
    </div>
  );
}
