'use client';
import {
  liveSchedule, formatClock, formatDistance, formatDuration, FINAL_STATUSES, nextStop, parseAddressLine, routeProgress, splitAddressText,
  type LatLng, type ParsedAddress, type Route, type Stop,
} from '@swiftroute/core';
import { Bot, Camera, ClipboardList, Flag, History, House, LayoutDashboard, Locate, Menu, Navigation, PackageCheck, Settings, X } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';
import { openExternal } from '@/components/ExternalNav';
import type { PlanMapProps } from '@/components/PlanMap';
import { MAX_SCAN_PHOTOS, scanImages, toJpegBase64 } from '@/lib/scan';
import { useRoute, useStore } from '@/lib/store';
import { getScanOrder, useMapTheme } from '@/lib/theme';

const PlanMap = dynamic<PlanMapProps>(() => import('@/components/PlanMap'), { ssr: false, loading: () => <div className="absolute inset-0 bg-[#f2f2f7]" /> });

type Sheet = 'peek' | 'half' | 'full';
const SHEET_HEIGHT: Record<Sheet, string> = { peek: '190px', half: '50dvh', full: '88dvh' };

const MENU = [
  { href: '/deliveries', label: 'Leveringen', icon: PackageCheck },
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/history', label: 'Eerdere ritten', icon: History },
  { href: '/assistant', label: 'Assistent', icon: Bot },
  { href: '/settings', label: 'Instellingen', icon: Settings },
];

/** Moet de route (opnieuw) gepland worden? Bijv. na het toevoegen van adressen. */
function needsOptimize(route?: Route): boolean {
  if (!route) return false;
  const open = route.stops.filter((s) => !FINAL_STATUSES.includes(s.status) && s.geocodeStatus !== 'failed');
  if (!open.length) return false;
  return !route.metrics || open.some((s) => !s.eta);
}

const dot = (s: Stop) =>
  s.geocodeStatus === 'failed' || ['not_home', 'refused', 'wrong_address'].includes(s.status)
    ? 'bg-red-500'
    : s.status === 'delivered'
      ? 'bg-green-500'
      : FINAL_STATUSES.includes(s.status)
        ? 'bg-gray-400'
        : 'bg-blue-600';

/**
 * Hoofdscherm, licht en rustig zoals Apple Kaarten: kaart, één zoekbalk om adressen achter elkaar toe te voegen,
 * en onderin één grote knop. Rittenlijst scannen kan direct vanaf hier.
 */
export default function MapHome() {
  const router = useRouter();
  const route = useRoute();
  const settings = useStore((s) => s.settings);
  const busy = useStore((s) => s.busy);
  const { dark } = useMapTheme();
  const { newRoute, addStopToRoute, importAddresses, optimize, deleteStop, setActive } = useStore.getState();
  const [sheet, setSheet] = useState<Sheet>('peek');
  const [menu, setMenu] = useState(false);
  const [me, setMe] = useState<LatLng | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | undefined>();
  const [focus, setFocus] = useState<{ lat: number; lng: number; key: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const drag = useRef<{ y: number } | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!('geolocation' in navigator)) return;
    const id = navigator.geolocation.watchPosition((p) => setMe({ lat: p.coords.latitude, lng: p.coords.longitude }), () => {}, { enableHighAccuracy: false, maximumAge: 30000 });
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  const flash = (msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2500);
  };

  /** Actieve rit, of een nieuwe als er nog geen is (of de vorige klaar is). Start = huidige positie. */
  const ensureRoute = useCallback((): Route => {
    const current = useStore.getState().routes.find((r) => r.id === useStore.getState().activeRouteId);
    if (current && !['completed', 'archived'].includes(current.status)) return current;
    // Vaste beginstop uit Instellingen gaat voor; anders je huidige locatie.
    const start = settings.defaultStart ?? (me ? { label: 'Mijn locatie', lat: me.lat, lng: me.lng } : undefined);
    return newRoute({ start, startTime: new Date().toISOString() });
  }, [me, newRoute, settings.defaultStart]);

  const near = route?.start ?? (me ? { ...me, label: '' } : undefined) ?? settings.defaultStart;

  const addOne = async (a: ParsedAddress, label: string) => {
    setError(null);
    const r = ensureRoute();
    try {
      await addStopToRoute(r.id, a);
      const added = useStore.getState().routes.find((x) => x.id === r.id)?.stops.at(-1);
      if (added?.geocodeStatus === 'failed') setError(`"${label}" niet gevonden. Kies een suggestie of controleer het adres.`);
      else flash(`✓ ${label}`);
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

  /** Foto('s) van de papieren rittenlijst → adressen direct in de rit. */
  const scanPhotos = async (files: FileList) => {
    setError(null);
    setWorking(files.length > 1 ? `${Math.min(files.length, MAX_SCAN_PHOTOS)} foto's voorbereiden…` : 'Rittenlijst lezen…');
    try {
      const images = await Promise.all(Array.from(files).slice(0, MAX_SCAN_PHOTOS).map(async (f) => {
        const { mediaType, data } = await toJpegBase64(f);
        return { mediaType, data };
      }));
      const res = await scanImages(images, (d, t) => t > 1 && setWorking(`Rittenlijst lezen… ${d}/${t} foto's`));
      if (!res.addresses.length) throw new Error('Geen adressen gevonden op de foto. Maak een scherpere foto met de hele lijst in beeld.');
      setWorking(`${res.addresses.length} adressen opzoeken…`);
      const r = ensureRoute();
      // Nieuwe rit uit een scan: standaard in de volgorde van de rittenlijst (instelbaar).
      if (!r.stops.length && getScanOrder() === 'list') await useStore.getState().setKeepOrder(r.id, true);
      const { failed } = await importAddresses(r.id, res.addresses);
      const extra = [failed ? `${failed} niet gevonden` : '', res.unreadable.length ? `${res.unreadable.length} regel(s) onleesbaar` : ''].filter(Boolean).join(', ');
      flash(`✓ ${res.addresses.length - failed} adressen van de foto${extra ? ` (${extra})` : ''}`);
      setSheet('half');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(null);
    }
  };

  const stops = useMemo(() => (route ? [...route.stops].sort((a, b) => a.sequence - b.sequence) : []), [route]);
  // Rit bezig: tijden live doorrekenen (achterstand/voorsprong en je echte tijd per stop), elke minuut bijgewerkt.
  const [minute, setMinute] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setMinute((m) => m + 1), 60_000);
    return () => clearInterval(id);
  }, []);
  const live = useMemo(() => {
    if (!route?.metrics || !route.stops.some((s) => s.status !== 'pending')) return undefined;
    return liveSchedule(route, { defaultServiceSec: settings.defaultServiceTimeSec });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, settings.defaultServiceTimeSec, minute]);
  const etaOf = (s: { id: string; eta?: string }) => live?.etas.get(s.id) ?? (s.eta ? new Date(s.eta) : undefined);
  const openStops = stops.filter((s) => !FINAL_STATUSES.includes(s.status));
  const failed = stops.filter((s) => s.geocodeStatus === 'failed');
  const stale = needsOptimize(route);
  const next = route ? nextStop(route) : undefined;
  const p = route ? routeProgress(route) : undefined;
  const selectedStop = stops.find((s) => s.id === selected);
  const status = working ?? busy;

  /** Eén knop: plannen (als dat nodig is) en meteen navigeren. */
  const planAndGo = async () => {
    if (!route) return;
    setError(null);
    try {
      if (stale) await optimize(route.id, route.mode);
      const r = useStore.getState().routes.find((x) => x.id === route.id);
      if (r && nextStop(r)) router.push('/navigate');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const onSelectStop = useCallback((s: Stop) => {
    setSelected(s.id);
    setSheet((x) => (x === 'peek' ? 'half' : x));
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    drag.current = { y: e.clientY };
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

  const keepOrder = !!route?.keepOrder;
  const mainLabel = !stops.length ? '' : stale ? (keepOrder ? 'Start rit' : 'Plan en start rit') : p && p.delivered + p.failed > 0 ? 'Verder rijden' : 'Start rit';

  return (
    <div className={`fixed inset-0 overflow-hidden ${dark ? 'dark bg-black text-white' : 'bg-[#f2f2f7] text-gray-900'}`}>
      <PlanMap route={route} me={me} selectedStopId={selected} onSelectStop={onSelectStop} focus={focus} padding={{ top: 90, bottom: 200 }} night={dark} />

      {/* Zoekbalk */}
      <div className="absolute inset-x-3 top-[max(12px,env(safe-area-inset-top))] z-20 mx-auto max-w-xl space-y-2 lg:left-4 lg:right-auto lg:w-[420px]">
        <AddressAutocomplete
          floating
          light={!dark}
          near={near}
          placeholder={stops.length ? 'Volgend adres…' : 'Typ een adres…'}
          onSelect={addOne}
          onPasteLines={addMany}
          leading={
            <button type="button" onClick={() => setMenu(true)} className={`pl-3.5 ${dark ? "text-white/60" : "text-gray-500"}`} aria-label="Menu">
              <Menu size={22} />
            </button>
          }
        />
        {status && (
          <div className="flex w-fit items-center gap-2 rounded-full bg-white px-3.5 py-2 text-sm font-medium text-blue-700 shadow-md dark:bg-[#1c1c1e] dark:text-blue-400">
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-blue-200 border-t-blue-600" />
            {status}
          </div>
        )}
        {toast && <div className="w-fit rounded-full bg-green-600 px-3.5 py-2 text-sm font-semibold text-white shadow-md">{toast}</div>}
        {error && (
          <div className="flex items-start gap-2 rounded-2xl bg-white px-3.5 py-2.5 text-sm text-red-700 shadow-md dark:bg-[#1c1c1e] dark:text-red-400">
            <span className="flex-1">{error}</span>
            <button onClick={() => setError(null)} className="text-gray-400" aria-label="Sluiten"><X size={16} /></button>
          </div>
        )}
      </div>

      {me && (
        <button
          onClick={() => setFocus({ ...me, key: String(Date.now()) })}
          className="absolute right-3 z-10 rounded-full bg-white p-3 text-blue-600 shadow-md transition-all lg:bottom-6 dark:bg-[#1c1c1e] dark:text-blue-400"
          style={{ bottom: `calc(${SHEET_HEIGHT[sheet]} + 12px)` }}
          aria-label="Mijn locatie"
        >
          <Locate size={20} />
        </button>
      )}

      <input ref={photoRef} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => { if (e.target.files?.length) void scanPhotos(e.target.files); e.target.value = ''; }} />

      {/* Onderpaneel (mobiel) / zijpaneel (desktop) */}
      <div
        className="absolute inset-x-0 bottom-0 z-10 flex flex-col rounded-t-[28px] bg-white shadow-[0_-6px_30px_rgba(0,0,0,0.12)] dark:bg-[#1c1c1e] dark:shadow-[0_-6px_30px_rgba(0,0,0,0.6)] transition-[height] duration-200 lg:bottom-4 lg:left-4 lg:right-auto lg:top-24 lg:!h-auto lg:w-[420px] lg:rounded-[28px]"
        style={{ height: SHEET_HEIGHT[sheet] }}
      >
        <div className="cursor-grab touch-none px-5 pb-3 pt-2 lg:cursor-default" onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
          <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-gray-300 lg:hidden dark:bg-white/25" />
          <div className="text-[22px] font-bold leading-tight">
            {!stops.length ? 'Waar bezorg je vandaag?' : `${openStops.length} ${openStops.length === 1 ? 'stop' : 'stops'}`}
            {p && p.delivered > 0 && <span className="ml-2 text-base font-semibold text-green-600">{p.delivered} afgeleverd</span>}
          </div>
          <div className="mt-0.5 truncate text-[15px] text-gray-500 dark:text-white/55">
            {!stops.length
              ? 'Typ adressen hierboven, of scan je rittenlijst.'
              : route?.metrics && !stale
                ? `${formatDuration(route.metrics.totalDurationSec)} · ${formatDistance(route.metrics.totalDistanceM)} · klaar ± ${formatClock(live?.finish ?? route.metrics.endTime)}`
                : 'Nog niet gepland'}
          </div>
        </div>

        <div className="px-4 pb-3">
          {!stops.length ? (
            <button className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 py-4 text-[17px] font-semibold text-white active:bg-blue-700 disabled:opacity-60" disabled={!!status} onClick={() => photoRef.current?.click()}>
              <Camera size={22} /> Scan rittenlijst
            </button>
          ) : (
            <div className="flex gap-2">
              {next || stale ? (
                <button className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-blue-600 py-4 text-[17px] font-semibold text-white active:bg-blue-700 disabled:opacity-60" disabled={!!status} onClick={planAndGo}>
                  <Navigation size={22} /> {status ? 'Bezig…' : mainLabel}
                </button>
              ) : (
                <div className="flex-1 rounded-2xl bg-green-50 py-4 text-center text-[17px] font-semibold text-green-700 dark:bg-green-500/15 dark:text-green-400">🎉 Alle stops gedaan</div>
              )}
              {/* Altijd bereikbaar: extra rittenlijst scannen (stops worden toegevoegd). */}
              <button className="flex w-16 flex-col items-center justify-center rounded-2xl bg-gray-100 text-[11px] font-semibold text-blue-600 active:bg-gray-200 disabled:opacity-60 dark:bg-white/10 dark:text-blue-400" disabled={!!status} onClick={() => photoRef.current?.click()} aria-label="Rittenlijst scannen">
                <Camera size={22} /> Scan
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
          {stops.length > 1 && (
            <div className="mx-4 mb-3">
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-gray-100 p-1 text-[15px] dark:bg-white/10" role="radiogroup" aria-label="Volgorde van de stops">
                {([[false, 'Slimste volgorde'], [true, 'Lijstvolgorde']] as const).map(([v, label]) => (
                  <button
                    key={label}
                    role="radio"
                    aria-checked={keepOrder === v}
                    disabled={!!status}
                    onClick={() => keepOrder !== v && void useStore.getState().setKeepOrder(route!.id, v).catch((e) => setError((e as Error).message))}
                    className={`rounded-lg py-2 font-medium ${keepOrder === v ? 'bg-white text-gray-900 shadow-sm dark:bg-[#3a3a3c] dark:text-white' : 'text-gray-500 dark:text-white/55'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 text-[13px] text-gray-500 dark:text-white/50">
                {keepOrder
                  ? 'Je rijdt de stops in de volgorde van je rittenlijst. Alleen de route ertussen wordt berekend.'
                  : route?.comparison && route.comparison.savedSec > 60 && !stale
                    ? `Geoptimaliseerd: ${formatDuration(route.comparison.savedSec)} sneller dan je lijstvolgorde.`
                    : 'De app zet de stops in de snelste volgorde.'}
              </div>
            </div>
          )}
          {failed.length > 0 && <div className="mx-4 mb-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/15 dark:text-red-300">{failed.length} adres(sen) niet gevonden. Tik erop om te verbeteren.</div>}

          {selectedStop && (
            <div className="mx-4 mb-3 space-y-3 rounded-2xl bg-gray-50 p-3.5 dark:bg-white/5">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-gray-500 dark:text-white/50">Stop {selectedStop.sequence}{etaOf(selectedStop) ? ` · aankomst ±${formatClock(etaOf(selectedStop)!)}` : ''}</div>
                  <div className="font-semibold">{selectedStop.formattedAddress ?? selectedStop.rawAddress}</div>
                </div>
                <button onClick={() => setSelected(undefined)} className="text-gray-400 dark:text-white/40" aria-label="Sluiten"><X size={18} /></button>
              </div>
              {selectedStop.geocodeStatus === 'failed' ? (
                <AddressAutocomplete
                  defaultValue={selectedStop.rawAddress}
                  clearOnSelect={false}
                  near={near}
                  placeholder="Verbeter het adres…"
                  submitLabel="Zoek"
                  onSelect={(a) => void useStore.getState().regeocodeStop(route!.id, selectedStop.id, { ...a, notes: selectedStop.notes }).catch((e) => setError((e as Error).message))}
                />
              ) : (
                selectedStop.lat !== undefined && (
                  <div className="flex gap-2">
                    <button className="flex-1 rounded-xl bg-white py-2.5 text-sm font-medium shadow-sm dark:bg-white/10" onClick={() => openExternal('apple', { lat: selectedStop.lat!, lng: selectedStop.lng! })}>Apple Kaarten</button>
                    <button className="flex-1 rounded-xl bg-white py-2.5 text-sm font-medium shadow-sm dark:bg-white/10" onClick={() => openExternal('google', { lat: selectedStop.lat!, lng: selectedStop.lng! })}>Google Maps</button>
                    <button className="rounded-xl bg-white px-3 py-2.5 text-sm font-medium text-red-600 shadow-sm dark:bg-white/10 dark:text-red-400" onClick={() => { void deleteStop(route!.id, selectedStop.id); setSelected(undefined); }}>Verwijder</button>
                  </div>
                )
              )}
            </div>
          )}

          <ul className="divide-y divide-gray-100 dark:divide-white/10">
            {stops.length > 0 && (
              <li>
                <Link href="/settings" className="flex items-center gap-3 px-4 py-2.5 text-[15px] text-gray-500 dark:text-white/55">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gray-100 dark:bg-white/10"><House size={15} /></span>
                  <span className="min-w-0 flex-1 truncate"><span className="font-semibold text-gray-700 dark:text-white/80">Begin</span> · {route?.start?.label ?? 'Mijn locatie'}</span>
                </Link>
              </li>
            )}
            {stops.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-4">
                <button
                  className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left"
                  onClick={() => {
                    setSelected(s.id);
                    if (s.lat !== undefined) setFocus({ lat: s.lat, lng: s.lng!, key: `${s.id}:${Date.now()}` });
                  }}
                >
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ${dot(s)}`}>
                    {s.geocodeStatus === 'failed' ? '!' : s.geocodeStatus === 'pending' ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : s.sequence}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[16px] ${FINAL_STATUSES.includes(s.status) ? 'text-gray-400 line-through dark:text-white/35' : ''}`}>{s.formattedAddress ?? s.rawAddress}</span>
                    <span className="block truncate text-[13px] text-gray-500 dark:text-white/50">
                      {s.geocodeStatus === 'failed' ? 'Niet gevonden, tik om te verbeteren' : etaOf(s) && !FINAL_STATUSES.includes(s.status) ? `Aankomst ±${formatClock(etaOf(s)!)}` : ''}
                      {s.notes ? ` · ${s.notes}` : ''}
                    </span>
                  </span>
                </button>
                <button onClick={() => deleteStop(route!.id, s.id)} className="p-2 text-gray-300 hover:text-red-500 dark:text-white/25" aria-label={`Verwijder ${s.formattedAddress ?? s.rawAddress}`}>
                  <X size={18} />
                </button>
              </li>
            ))}
            {stops.length > 0 && (
              <li>
                <Link href="/settings" className="flex items-center gap-3 px-4 py-2.5 text-[15px] text-gray-500 dark:text-white/55">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gray-100 dark:bg-white/10"><Flag size={15} /></span>
                  <span className="min-w-0 flex-1 truncate"><span className="font-semibold text-gray-700 dark:text-white/80">Eind</span> · {route?.end?.label ?? <span className="text-blue-600 dark:text-blue-400">eindstop instellen</span>}</span>
                </Link>
              </li>
            )}
          </ul>

          <div className="space-y-1 px-4 py-3">
            {stops.length > 0 && (
              <button className="flex w-full items-center gap-3 rounded-xl px-1 py-2.5 text-[16px] text-blue-600 dark:text-blue-400" disabled={!!status} onClick={() => photoRef.current?.click()}>
                <Camera size={20} /> Rittenlijst scannen
              </button>
            )}
            <Link href="/routes/new" className="flex w-full items-center gap-3 rounded-xl px-1 py-2.5 text-[16px] text-blue-600 dark:text-blue-400">
              <ClipboardList size={20} /> Lijst plakken of Excel
            </Link>
            {route && stops.length > 0 && (
              <button
                className="w-full py-3 text-center text-sm text-gray-400 dark:text-white/40"
                onClick={() => {
                  if (confirm('Nieuwe, lege rit beginnen? De huidige blijft bewaard bij eerdere ritten.')) setActive(undefined);
                }}
              >
                Nieuwe rit beginnen
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Menu */}
      {menu && (
        <div className={`fixed inset-0 z-50 flex ${dark ? 'dark' : ''}`} onClick={() => setMenu(false)}>
          <nav className="h-full w-72 bg-white p-5 dark:bg-[#1c1c1e] dark:text-white pt-[max(20px,env(safe-area-inset-top))] shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-6 text-xl font-bold">SwiftRoute</div>
            {MENU.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} className="flex items-center gap-3 rounded-xl px-3 py-3 text-[16px] text-gray-800 hover:bg-gray-50 dark:text-white/90 dark:hover:bg-white/5">
                <Icon size={20} className="text-gray-500 dark:text-white/50" /> {label}
              </Link>
            ))}
          </nav>
          <div className="flex-1 bg-black/30" />
        </div>
      )}
    </div>
  );
}
