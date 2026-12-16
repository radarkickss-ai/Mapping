'use client';
import {
  detectDeviation, formatClock, formatDistance, formatDuration, hasArrived, haversineM, nextStop, remainingAlongLine, routeProgress,
  type DeviationState, type NavStep,
} from '@swiftroute/core';
import { Check, Locate, Navigation, PackageCheck, Volume2, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { openExternal } from '@/components/ExternalNav';
import { Map } from '@/components/Map';
import { Empty, ErrorNote, ProgressBar } from '@/components/ui';
import { api } from '@/lib/api';
import { useRoute, useStore } from '@/lib/store';

type Pos = { lat: number; lng: number; accuracy?: number };

function speak(text: string) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'nl-NL';
  window.speechSynthesis.speak(u);
}

/** Geïntegreerde navigatie: live GPS, volgende bestemming, ETA, afwijkingsdetectie, gesproken instructies. */
export default function NavigatePage() {
  const route = useRoute();
  const settings = useStore((s) => s.settings);
  const setStatus = useStore((s) => s.setStatus);
  const reoptimize = useStore((s) => s.reoptimize);
  const [me, setMe] = useState<Pos | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [leg, setLeg] = useState<{ coords: [number, number][]; distanceM: number; durationSec: number; steps: NavStep[]; forStopId: string; mock: boolean } | null>(null);
  const [legError, setLegError] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [voice, setVoice] = useState(settings.voiceGuidance);
  const dev = useRef<DeviationState>({});
  const lastSpoken = useRef<string>('');
  const fetching = useRef(false);

  const next = route ? nextStop(route) : undefined;

  // Scherm aan houden tijdens het navigeren (Screen Wake Lock API, o.a. Safari iOS 16.4+ en Chrome).
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null;
    const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    const acquire = async () => {
      try {
        if (wl && document.visibilityState === 'visible') lock = await wl.request('screen');
      } catch {
        /* niet ondersteund of geweigerd: navigatie werkt gewoon door */
      }
    };
    void acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release();
    };
  }, []);

  // Live GPS
  useEffect(() => {
    if (!('geolocation' in navigator)) {
      setGpsError('GPS wordt niet ondersteund door deze browser.');
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setGpsError(null);
        setMe({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy });
      },
      (e) => setGpsError(e.code === 1 ? 'Geef toestemming voor locatie om live te navigeren.' : 'GPS-signaal niet beschikbaar.'),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  // Zet de volgende stop op "onderweg"
  useEffect(() => {
    if (route && next && next.status !== 'en_route') void setStatus(route.id, next.id, 'en_route');
  }, [route, next, setStatus]);

  const fetchLeg = useCallback(async (from: Pos, stopId: string, lat: number, lng: number) => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const g = await api.geometry([from, { lat, lng }], true);
      setLeg({ coords: g.coordinates, distanceM: g.distanceM, durationSec: g.durationSec, steps: g.steps ?? [], forStopId: stopId, mock: g.mock });
      setLegError(null);
    } catch (e) {
      setLegError((e as Error).message);
    } finally {
      fetching.current = false;
    }
  }, []);

  // Rit ophalen bij nieuwe bestemming
  useEffect(() => {
    if (me && next?.lat !== undefined && leg?.forStopId !== next.id) void fetchLeg(me, next.id, next.lat, next.lng!);
  }, [me, next, leg?.forStopId, fetchLeg]);

  // Afwijkingsdetectie → nieuwe rit berekenen
  useEffect(() => {
    if (!me || !leg || !next || next.lat === undefined || leg.mock) return;
    const r = detectDeviation(me, leg.coords, dev.current);
    dev.current = r.state;
    if (r.shouldReroute) {
      if (voice) speak('Je wijkt af van de route. Route wordt herberekend.');
      void fetchLeg(me, next.id, next.lat, next.lng!);
    }
  }, [me, leg, next, voice, fetchLeg]);

  // Volgende instructie + gesproken begeleiding
  const remainingM = me && leg ? remainingAlongLine(me, leg.coords) : leg?.distanceM;
  const upcoming = me && leg?.steps.length
    ? leg.steps.find((s, i) => i > 0 && haversineM(me, { lat: s.location[0], lng: s.location[1] }) > 15 && remainingAlongLine({ lat: s.location[0], lng: s.location[1] }, leg.coords) < (remainingM ?? Infinity)) ?? leg.steps[leg.steps.length - 1]
    : undefined;
  const distToStep = me && upcoming ? haversineM(me, { lat: upcoming.location[0], lng: upcoming.location[1] }) : undefined;
  useEffect(() => {
    if (!voice || !upcoming || distToStep === undefined) return;
    const key = `${upcoming.instruction}@${upcoming.location.join(',')}`;
    if (distToStep < 200 && lastSpoken.current !== key) {
      lastSpoken.current = key;
      speak(`Over ${Math.round(distToStep / 10) * 10} meter: ${upcoming.instruction}`);
    }
  }, [voice, upcoming, distToStep]);

  const arrived = !!(me && next?.lat !== undefined && hasArrived(me, { lat: next.lat, lng: next.lng! }, 50));
  useEffect(() => {
    if (arrived && voice && next) speak(`Je bent aangekomen bij stop ${next.sequence}`);
  }, [arrived, voice, next]);

  if (!route?.metrics) {
    return (
      <Empty>
        <p>Optimaliseer eerst een route om te navigeren.</p>
        <Link href="/" className="btn-primary">Naar de kaart</Link>
      </Empty>
    );
  }
  const p = routeProgress(route);
  if (!next) {
    return (
      <Empty>
        <p className="text-2xl">🎉 Route voltooid!</p>
        <p>{p.delivered} afgeleverd, {p.failed} mislukt.</p>
        <Link href="/" className="btn-primary">Naar dashboard</Link>
      </Empty>
    );
  }
  const legRatio = leg && remainingM !== undefined && leg.distanceM > 0 ? Math.min(1, remainingM / leg.distanceM) : 1;
  const etaLeg = leg ? new Date(Date.now() + leg.durationSec * legRatio * 1000) : undefined;

  const complete = async (status: 'delivered' | 'not_home' | 'retry') => {
    await setStatus(route.id, next.id, status);
    setLeg(null);
    dev.current = {};
  };

  return (
    <div className="fixed inset-0 flex flex-col bg-ink-900">
      <div className="relative flex-1">
        <Map route={route} me={me} leg={leg?.coords} follow={follow} className="h-full w-full" />
        <div className="absolute inset-x-3 top-[max(12px,env(safe-area-inset-top))] z-[500] space-y-2">
          <div className="card p-3">
            <div className="flex items-center gap-3">
              <Link href="/" className="rounded-xl p-2 text-white/60" aria-label="Terug naar kaart"><X /></Link>
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-neon-500 text-ink-900"><Navigation /></div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-lg font-bold">{upcoming?.instruction ?? (leg ? 'Volg de route' : 'Route ophalen…')}</div>
                <div className="text-sm text-white/60">{distToStep !== undefined ? `over ${formatDistance(distToStep)}` : ''}</div>
              </div>
              <button className={`rounded-xl p-2 ${voice ? 'text-neon-400' : 'text-white/30'}`} onClick={() => setVoice((v) => !v)} aria-label="Spraak aan/uit"><Volume2 /></button>
              <button className={`rounded-xl p-2 ${follow ? 'text-neon-400' : 'text-white/30'}`} onClick={() => setFollow((f) => !f)} aria-label="Volgen"><Locate /></button>
            </div>
          </div>
          {gpsError && <ErrorNote error={gpsError} />}
          {legError && <ErrorNote error={`${legError} Gebruik eventueel externe navigatie.`} />}
          {leg?.mock && <div className="rounded-xl bg-amber-500/15 px-3 py-2 text-xs text-amber-200">Mockmodus: geen echte rijroute/instructies beschikbaar.</div>}
        </div>
      </div>
      <div className="space-y-3 border-t border-white/10 bg-navy-950 p-4 pb-[max(16px,env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs uppercase tracking-wide text-white/40">Stop {next.sequence} van {route.stops.length}</div>
            <div className="truncate text-xl font-bold">{next.formattedAddress ?? next.rawAddress}</div>
            {next.notes && <div className="mt-1 text-sm text-amber-200">📝 {next.notes}</div>}
          </div>
          <div className="shrink-0 text-right">
            <div className="text-2xl font-extrabold text-neon-400">{etaLeg ? formatClock(etaLeg) : next.eta ? formatClock(next.eta) : '—'}</div>
            <div className="text-xs text-white/50">{remainingM !== undefined ? formatDistance(remainingM) : ''}{leg ? ` · ${formatDuration(leg.durationSec * legRatio)}` : ''}</div>
          </div>
        </div>
        <ProgressBar pct={p.progressPct} />
        <button className={`btn-primary w-full py-5 text-xl ${arrived ? 'animate-pulse' : ''}`} onClick={() => complete('delivered')}>
          <Check size={26} /> AFGELEVERD
        </button>
        <div className="grid grid-cols-4 gap-2">
          <button className="btn-secondary px-2 py-2 text-sm" onClick={() => complete('not_home')}><X size={16} /> Niet thuis</button>
          <button className="btn-secondary px-2 py-2 text-sm" onClick={() => complete('retry')}>Overslaan</button>
          <button className="btn-secondary px-2 py-2 text-sm" onClick={() => next.lat !== undefined && openExternal(settings.preferredNavigation === 'apple' ? 'apple' : 'google', { lat: next.lat, lng: next.lng! })}>Extern</button>
          <Link href="/deliveries" className="btn-secondary px-2 py-2 text-sm"><PackageCheck size={16} /> Meer</Link>
        </div>
        <button className="w-full text-center text-xs text-white/40 underline" onClick={() => reoptimize(route.id, me ?? undefined).catch(() => setLegError('Herberekenen vereist internet.'))}>
          Resterende route herberekenen vanaf mijn locatie
        </button>
      </div>
    </div>
  );
}
