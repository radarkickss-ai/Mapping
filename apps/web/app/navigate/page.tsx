'use client';
import {
  announcementStage, buildRouteIndex, formatClock, formatDuration, formatNavDistance, haversineM, maneuverText, navProgress, nextStop, routeProgress, stepPositions,
  type NavStep, type RouteIndex,
} from '@swiftroute/core';
import { Check, ExternalLink, List, LocateFixed, Volume2, VolumeX, X } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { openExternal } from '@/components/ExternalNav';
import { ManeuverIcon } from '@/components/ManeuverIcon';
import type { NavMapProps } from '@/components/NavMap';
import { Empty } from '@/components/ui';
import { api } from '@/lib/api';
import { useRoute, useStore } from '@/lib/store';

const NavMap = dynamic<NavMapProps>(() => import('@/components/NavMap'), { ssr: false, loading: () => <div className="absolute inset-0 bg-ink-900" /> });

type Fix = { lat: number; lng: number; accuracy?: number; heading?: number | null; speed?: number | null; t: number };
type Leg = { coords: [number, number][]; distanceM: number; durationSec: number; steps: NavStep[]; forStopId: string; mock: boolean; idx: RouteIndex; stepAlong: number[] };

function speak(text: string) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'nl-NL';
  u.rate = 1.02;
  window.speechSynthesis.speak(u);
}

const isNight = () => {
  const h = new Date().getHours();
  return h < 7 || h >= 18;
};

/**
 * Turn-by-turn navigatie zoals Google Maps / Apple Kaarten:
 * meedraaiende 3D-kaart, groene instructiebalk met afslagpijl en afstand, aankomsttijd onderin,
 * gesproken aanwijzingen en automatisch herrouteren bij afwijken.
 * Testen zonder rijden: /navigate?demo=1 rijdt de route virtueel af.
 */
export default function NavigatePage() {
  const route = useRoute();
  const settings = useStore((s) => s.settings);
  const setStatus = useStore((s) => s.setStatus);
  const [fix, setFix] = useState<Fix | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [leg, setLeg] = useState<Leg | null>(null);
  const [legError, setLegError] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [overview, setOverview] = useState(false);
  const [voice, setVoice] = useState(settings.voiceGuidance);
  const [showList, setShowList] = useState(false);
  const [night] = useState(isNight);
  // ?demo of ?demo=4 (4× sneller) rijdt de route virtueel af.
  const [demoSpeed] = useState(() => {
    if (typeof window === 'undefined') return 0;
    const v = new URLSearchParams(window.location.search).get('demo');
    return v === null ? 0 : Math.max(1, Number(v) || 1);
  });
  const demo = demoSpeed > 0;
  const fetching = useRef(false);
  const segHint = useRef(0);
  const spoken = useRef(new Set<string>());
  const offSince = useRef<number | null>(null);
  const lastBearing = useRef(0);

  const next = route ? nextStop(route) : undefined;

  // Scherm aan houden (Screen Wake Lock).
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null;
    const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    const acquire = async () => {
      try {
        if (wl && document.visibilityState === 'visible') lock = await wl.request('screen');
      } catch {
        /* niet ondersteund */
      }
    };
    void acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release();
    };
  }, []);

  // Live GPS (niet in demo-modus).
  useEffect(() => {
    if (demo) return;
    if (!('geolocation' in navigator)) {
      setGpsError('GPS wordt niet ondersteund door deze browser.');
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setGpsError(null);
        setFix({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, heading: p.coords.heading, speed: p.coords.speed, t: Date.now() });
      },
      (e) => setGpsError(e.code === 1 ? 'Geef toestemming voor locatie om te navigeren.' : 'GPS-signaal niet beschikbaar.'),
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [demo]);

  // Volgende stop op "onderweg" zetten.
  useEffect(() => {
    if (route && next && next.status !== 'en_route') void setStatus(route.id, next.id, 'en_route');
  }, [route, next, setStatus]);

  const fetchLeg = useCallback(async (from: { lat: number; lng: number }, stopId: string, lat: number, lng: number) => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const g = await api.geometry([from, { lat, lng }], true);
      const idx = buildRouteIndex(g.coordinates);
      const steps = g.steps ?? [];
      setLeg({ coords: g.coordinates, distanceM: g.distanceM, durationSec: g.durationSec, steps, forStopId: stopId, mock: g.mock, idx, stepAlong: stepPositions(steps, idx) });
      segHint.current = 0;
      spoken.current.clear();
      offSince.current = null;
      setLegError(null);
    } catch (e) {
      setLegError((e as Error).message);
    } finally {
      fetching.current = false;
    }
  }, []);

  // Rit ophalen bij een nieuwe bestemming. In demo-modus vertrekken we vanaf de startlocatie.
  const origin = fix ?? (demo && route?.start ? { lat: route.start.lat, lng: route.start.lng } : null);
  useEffect(() => {
    if (origin && next?.lat !== undefined && leg?.forStopId !== next.id) void fetchLeg(origin, next.id, next.lat, next.lng!);
  }, [origin, next, leg?.forStopId, fetchLeg]);

  // Demo: rijd de route virtueel af (~40 km/u), handig om de navigatie te bekijken zonder te rijden.
  useEffect(() => {
    if (!demo || !leg) return;
    let along = 0;
    const id = setInterval(() => {
      along = Math.min(leg.idx.total, along + 11 * demoSpeed * 0.5);
      const c = leg.idx.cum;
      let i = 0;
      while (i < c.length - 2 && c[i + 1] < along) i++;
      const t = c[i + 1] > c[i] ? (along - c[i]) / (c[i + 1] - c[i]) : 0;
      const a = leg.coords[i], b = leg.coords[i + 1] ?? a;
      setFix({ lat: a[0] + t * (b[0] - a[0]), lng: a[1] + t * (b[1] - a[1]), speed: 11, t: Date.now() });
    }, 500);
    return () => clearInterval(id);
  }, [demo, demoSpeed, leg]);

  // Voortgang langs de rit.
  const progress = useMemo(() => {
    if (!fix || !leg || leg.coords.length < 2) return null;
    const p = navProgress(fix, leg.idx, leg.stepAlong, segHint.current);
    return p;
  }, [fix, leg]);
  useEffect(() => {
    if (progress) segHint.current = progress.segment;
  }, [progress]);

  // Positie op de weg "vastklikken" en rijrichting bepalen (zoals navigatie-apps).
  const position = useMemo(() => {
    if (!fix) return null;
    const onRoad = progress && progress.offRouteM < 30;
    const moving = (fix.speed ?? 0) > 1.5;
    let bearing = lastBearing.current;
    if (onRoad) bearing = progress!.bearing;
    else if (moving && fix.heading != null && !Number.isNaN(fix.heading)) bearing = fix.heading;
    lastBearing.current = bearing;
    return onRoad ? { ...progress!.point, bearing } : { lat: fix.lat, lng: fix.lng, bearing };
  }, [fix, progress]);

  const step = progress && leg && progress.nextStep >= 0 ? leg.steps[progress.nextStep] : undefined;
  const after = progress && leg && progress.nextStep >= 0 ? leg.steps[progress.nextStep + 1] : undefined;
  const afterGap = progress && leg && after ? leg.stepAlong[progress.nextStep + 1] - leg.stepAlong[progress.nextStep] : Infinity;
  const arrived = !!(fix && next?.lat !== undefined && (haversineM(fix, { lat: next.lat, lng: next.lng! }) < 50 || (progress && progress.remainingM < 35)));

  // Gesproken aanwijzingen: ver, dichtbij en nu.
  useEffect(() => {
    if (!voice || !progress || !step) return;
    const stage = announcementStage(progress.distToNextM, fix?.speed ?? 10);
    if (!stage) return;
    const key = `${progress.nextStep}:${stage}`;
    if (spoken.current.has(key)) return;
    spoken.current.add(key);
    const text = maneuverText(step);
    speak(stage === 'now' ? text : `Over ${formatNavDistance(progress.distToNextM).replace(' m', ' meter').replace(' km', ' kilometer')}, ${text.charAt(0).toLowerCase()}${text.slice(1)}`);
  }, [voice, progress, step, fix?.speed]);

  useEffect(() => {
    if (arrived && next && voice && !spoken.current.has(`arrived:${next.id}`)) {
      spoken.current.add(`arrived:${next.id}`);
      speak(`Je bent aangekomen bij stop ${next.sequence}, ${next.street ?? ''} ${next.houseNumber ?? ''}`);
    }
  }, [arrived, next, voice]);

  // Afwijken van de route → na 8 s opnieuw berekenen.
  useEffect(() => {
    if (!progress || !fix || !next || next.lat === undefined || leg?.mock) return;
    const threshold = 45 + Math.min(60, fix.accuracy ?? 0);
    if (progress.offRouteM <= threshold) {
      offSince.current = null;
      return;
    }
    offSince.current ??= Date.now();
    if (Date.now() - offSince.current > 8000) {
      if (voice) speak('Route wordt herberekend');
      void fetchLeg(fix, next.id, next.lat, next.lng!);
    }
  }, [progress, fix, next, leg?.mock, voice, fetchLeg]);

  if (!route?.metrics) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <Empty>
          <p>Optimaliseer eerst een route om te navigeren.</p>
          <Link href="/" className="btn-primary">Naar de kaart</Link>
        </Empty>
      </div>
    );
  }
  const rp = routeProgress(route);
  if (!next) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <Empty>
          <p className="text-2xl">🎉 Route voltooid!</p>
          <p>{rp.delivered} afgeleverd, {rp.failed} mislukt.</p>
          <Link href="/" className="btn-primary">Naar de kaart</Link>
        </Empty>
      </div>
    );
  }

  const remainingM = progress?.remainingM ?? leg?.distanceM;
  const remainingSec = leg && remainingM !== undefined && leg.distanceM > 0 ? leg.durationSec * (remainingM / leg.distanceM) : undefined;
  const eta = remainingSec !== undefined ? new Date(Date.now() + remainingSec * 1000) : next.eta ? new Date(next.eta) : undefined;
  const speedKmh = fix?.speed != null && fix.speed >= 0 ? Math.round(fix.speed * 3.6) : null;

  const complete = async (status: 'delivered' | 'not_home' | 'retry') => {
    await setStatus(route.id, next.id, status);
    setLeg(null);
    setFollow(true);
    setOverview(false);
  };

  return (
    <div className="fixed inset-0 overflow-hidden bg-ink-900">
      <NavMap
        route={route}
        leg={leg?.coords}
        traveled={progress ? { segment: progress.segment, point: progress.point } : null}
        position={position}
        follow={follow && !overview}
        overview={overview}
        onUserMove={() => setFollow(false)}
        night={night}
        insets={{ top: 150, bottom: 190 }}
      />

      {/* Instructiebalk (groen, zoals Google Maps) */}
      <div className="absolute inset-x-2 top-[max(8px,env(safe-area-inset-top))] z-10 space-y-1.5">
        <div className="flex items-center gap-3 rounded-2xl bg-[#0b7a43] px-4 py-3 text-white shadow-2xl">
          <ManeuverIcon kind={arrived ? 'arrive' : step?.maneuver} size={52} className="shrink-0" />
          <div className="min-w-0 flex-1">
            {arrived ? (
              <div className="text-2xl font-extrabold leading-tight">Aangekomen</div>
            ) : step && progress ? (
              <>
                <div className="text-3xl font-extrabold leading-none tracking-tight">{formatNavDistance(progress.distToNextM)}</div>
                <div className="mt-1 truncate text-lg font-semibold leading-tight">{step.maneuver === 'arrive' ? (next.street ?? 'Bestemming') : step.street ?? maneuverText(step)}</div>
              </>
            ) : (
              <div className="text-xl font-bold">{leg ? 'Volg de route' : legError ? 'Geen route' : 'Route berekenen…'}</div>
            )}
          </div>
        </div>
        {after && afterGap < 350 && !arrived && after.maneuver !== 'straight' && (
          <div className="flex w-fit items-center gap-2 rounded-xl bg-[#075a31] px-3 py-1.5 text-sm font-semibold text-white shadow-lg">
            Dan <ManeuverIcon kind={after.maneuver} size={22} />
          </div>
        )}
        {(gpsError || legError) && <div className="rounded-xl bg-red-950/90 px-3 py-2 text-sm text-red-200">{gpsError ?? `${legError} Gebruik eventueel externe navigatie.`}</div>}
        {leg?.mock && <div className="rounded-xl bg-amber-950/90 px-3 py-2 text-xs text-amber-200">Mockmodus: geen echte rijroute beschikbaar.</div>}
        {demo && <div className="w-fit rounded-full bg-black/60 px-3 py-1 text-xs text-white/80">Demo-rit (gesimuleerde GPS)</div>}
      </div>

      {/* Knoppen rechts */}
      <div className="absolute right-3 z-10 flex flex-col gap-2" style={{ bottom: arrived ? 300 : 200 }}>
        <button onClick={() => setVoice((v) => !v)} className="rounded-full bg-white p-3 text-ink-900 shadow-xl" aria-label="Spraak aan/uit">
          {voice ? <Volume2 size={20} /> : <VolumeX size={20} />}
        </button>
        <button onClick={() => setOverview((o) => !o)} className={`rounded-full p-3 shadow-xl ${overview ? 'bg-[#2f7cf6] text-white' : 'bg-white text-ink-900'}`} aria-label="Overzicht">
          <List size={20} />
        </button>
      </div>
      {(!follow || overview) && (
        <button
          onClick={() => {
            setFollow(true);
            setOverview(false);
          }}
          className="absolute left-3 z-10 flex items-center gap-2 rounded-full bg-white px-4 py-2.5 font-semibold text-[#2f7cf6] shadow-xl"
          style={{ bottom: arrived ? 300 : 200 }}
        >
          <LocateFixed size={18} /> Hercentreren
        </button>
      )}
      {speedKmh !== null && follow && !overview && !arrived && (
        <div className="absolute left-3 z-10 flex h-14 w-14 flex-col items-center justify-center rounded-full border-2 border-white/80 bg-ink-900/85 text-white shadow-xl" style={{ bottom: 200 }}>
          <span className="text-lg font-bold leading-none">{speedKmh}</span>
          <span className="text-[9px] text-white/60">km/u</span>
        </div>
      )}

      {/* Onderbalk: aankomsttijd zoals Google/Apple, plus afleveren */}
      <div className="absolute inset-x-0 bottom-0 z-10 rounded-t-3xl bg-white px-4 pb-[max(14px,env(safe-area-inset-bottom))] pt-3 text-ink-900 shadow-[0_-8px_30px_rgba(0,0,0,0.35)]">
        <div className="flex items-center gap-3">
          <Link href="/" className="rounded-full bg-black/5 p-2.5" aria-label="Navigatie stoppen"><X size={22} /></Link>
          <div className="min-w-0 flex-1 text-center">
            <div className="text-2xl font-extrabold text-[#0b7a43]">{remainingSec !== undefined ? formatDuration(remainingSec) : '—'}</div>
            <div className="text-sm text-black/55">
              {remainingM !== undefined ? formatNavDistance(remainingM) : ''}{eta ? ` · ${formatClock(eta)}` : ''}
            </div>
          </div>
          <button onClick={() => setShowList((v) => !v)} className="rounded-full bg-black/5 p-2.5" aria-label="Stop-details"><ExternalLink size={20} /></button>
        </div>
        <div className="mt-2 truncate text-center text-sm font-medium text-black/70">
          Stop {next.sequence} van {route.stops.length} · {next.formattedAddress ?? next.rawAddress}
        </div>
        {next.notes && <div className="mt-1 truncate text-center text-sm text-amber-700">📝 {next.notes}</div>}
        {arrived ? (
          <div className="mt-3 space-y-2">
            <button className="btn w-full bg-[#0b7a43] py-4 text-xl text-white" onClick={() => complete('delivered')}><Check size={24} /> AFGELEVERD</button>
            <div className="grid grid-cols-2 gap-2">
              <button className="btn bg-black/5 py-2.5 text-sm" onClick={() => complete('not_home')}>Niet thuis</button>
              <button className="btn bg-black/5 py-2.5 text-sm" onClick={() => complete('retry')}>Overslaan</button>
            </div>
          </div>
        ) : (
          <button className="btn mt-2 w-full bg-black/5 py-2.5 text-sm font-semibold" onClick={() => complete('delivered')}><Check size={16} /> Al afgeleverd</button>
        )}
        {showList && (
          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-black/10 pt-3">
            <button className="btn bg-black/5 py-2.5 text-sm" onClick={() => next.lat !== undefined && openExternal('google', { lat: next.lat, lng: next.lng! })}>Google Maps</button>
            <button className="btn bg-black/5 py-2.5 text-sm" onClick={() => next.lat !== undefined && openExternal('apple', { lat: next.lat, lng: next.lng! })}>Apple Kaarten</button>
            <Link href="/deliveries" className="btn col-span-2 bg-black/5 py-2.5 text-sm">Alle leveringen & afleverbewijs</Link>
          </div>
        )}
      </div>
    </div>
  );
}
