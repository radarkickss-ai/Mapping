'use client';
import {
  bearingDeg, liveSchedule, announcementStage, buildRouteIndex, destinationSide, formatClock, formatDuration, formatNavDistance, haversineM, maneuverText, navProgress, nextStop, preferenceForMode, remainingStops, routeProgress,
  significantSteps, sliceRoute, speedLimitAt, cameraTiles, camerasOnRoute, nextCamera, type CameraOnRoute, type SpeedCamera, stepPositions, type NavStep, type RouteIndex,
} from '@swiftroute/core';
import { Check, ExternalLink, List, ListOrdered, LocateFixed, MapPin, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { openExternal } from '@/components/ExternalNav';
import { LaneGuide, ManeuverIcon } from '@/components/ManeuverIcon';
import type { NavMapProps } from '@/components/NavMap';
import { Empty } from '@/components/ui';
import { api } from '@/lib/api';
import { useRoute, useStore } from '@/lib/store';
import { useMapTheme } from '@/lib/theme';

const NavMap = dynamic<NavMapProps>(() => import('@/components/NavMap'), { ssr: false, loading: () => <div className="absolute inset-0 bg-ink-900" /> });

type Fix = { lat: number; lng: number; accuracy?: number; heading?: number | null; speed?: number | null; t: number };
type Leg = {
  coords: [number, number][]; distanceM: number; durationSec: number; steps: NavStep[]; forStopId: string; mock: boolean; idx: RouteIndex; stepAlong: number[];
  trafficAware: boolean; trafficDelaySec: number; fetchedAt: number;
  speedLimits?: { from: number; to: number; kmh: number }[];
};

/** Hoe vaak we tijdens het rijden opnieuw naar het verkeer kijken (alleen met live verkeer). */
const TRAFFIC_RECHECK_MS = 2 * 60 * 1000;

function speak(text: string) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'nl-NL';
  u.rate = 1.02;
  window.speechSynthesis.speak(u);
}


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
  const prioritize = useStore((s) => s.prioritizeStop);
  const removeStop = useStore((s) => s.deleteStop);
  const reoptimize = useStore((s) => s.reoptimize);
  const [showStops, setShowStops] = useState(false);
  const [endReached, setEndReached] = useState(false);
  const [rerouting, setRerouting] = useState(false);
  const lastReroute = useRef(0);
  const prevFix = useRef<{ lat: number; lng: number } | null>(null);
  const course = useRef<number | undefined>(undefined);
  const wrongSince = useRef<number | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [leg, setLeg] = useState<Leg | null>(null);
  const [legError, setLegError] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [overview, setOverview] = useState(false);
  const [voice, setVoice] = useState(settings.voiceGuidance);
  const [showList, setShowList] = useState(false);
  const { dark: night } = useMapTheme();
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

  // Alle stops klaar en een eindstop ingesteld? Dan navigeren we daarheen.
  const stopNext = route ? nextStop(route) : undefined;
  const endStop = useMemo(
    () =>
      route?.end && !stopNext && !endReached && route.stops.some((s) => s.status !== 'pending')
        ? ({ id: '__end', sequence: route.stops.length + 1, status: 'pending', lat: route.end.lat, lng: route.end.lng, rawAddress: route.end.label, formattedAddress: `Eindpunt · ${route.end.label}`, street: route.end.label } as unknown as NonNullable<typeof stopNext>)
        : undefined,
    [route?.end, stopNext, endReached, route?.stops],
  );
  const next = stopNext ?? endStop;
  // Stops na de huidige (voor "Daarna" en de eindtijd van de rit).
  const later = useMemo(() => (route && next ? remainingStops(route).filter((s) => s.id !== next.id && s.geocodeStatus !== 'failed') : []), [route, next]);

  // Kaart verschoven? Na 8 s vanzelf terug naar volgen, zoals Google Maps.
  useEffect(() => {
    if (follow || overview) return;
    const id = setTimeout(() => setFollow(true), 8000);
    return () => clearTimeout(id);
  }, [follow, overview]);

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
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [demo]);

  // Volgende stop op "onderweg" zetten.
  useEffect(() => {
    if (route && next && next.id !== '__end' && next.status !== 'en_route') void setStatus(route.id, next.id, 'en_route');
  }, [route, next, setStatus]);

  const prefer = preferenceForMode(route?.mode);
  const loadLeg = useCallback(
    async (from: { lat: number; lng: number }, stopId: string, lat: number, lng: number, heading?: number): Promise<Leg> => {
      const g = await api.geometry([from, { lat, lng }], true, prefer, heading);
      const idx = buildRouteIndex(g.coordinates);
      const steps = significantSteps(g.steps ?? []);
      return {
        coords: g.coordinates, distanceM: g.distanceM, durationSec: g.durationSec, steps, forStopId: stopId, mock: g.mock, idx, stepAlong: stepPositions(steps, idx),
        trafficAware: !!g.trafficAware, trafficDelaySec: g.trafficDelaySec ?? 0, fetchedAt: Date.now(),
        speedLimits: g.speedLimits,
      };
    },
    [prefer],
  );

  const fetchLeg = useCallback(async (from: { lat: number; lng: number }, stopId: string, lat: number, lng: number, heading?: number) => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      setLeg(await loadLeg(from, stopId, lat, lng, heading));
      segHint.current = 0;
      spoken.current.clear();
      offSince.current = null;
      setLegError(null);
    } catch (e) {
      setLegError((e as Error).message);
    } finally {
      fetching.current = false;
      setRerouting(false);
    }
  }, [loadLeg]);

  // Rit ophalen bij een nieuwe bestemming. In demo-modus vertrekken we vanaf de startlocatie.
  const origin = fix ?? (demo && route?.start ? { lat: route.start.lat, lng: route.start.lng } : null);
  useEffect(() => {
    if (origin && next?.lat !== undefined && leg?.forStopId !== next.id) void fetchLeg(origin, next.id, next.lat, next.lng!, course.current);
  }, [origin, next, leg?.forStopId, fetchLeg]);

  // Demo: rijd de route virtueel af (~40 km/u), handig om de navigatie te bekijken zonder te rijden.
  useEffect(() => {
    if (!demo || !leg) return;
    let along = 0;
    const id = setInterval(() => {
      along = Math.min(leg.idx.total, along + 11 * demoSpeed);
      const c = leg.idx.cum;
      let i = 0;
      while (i < c.length - 2 && c[i + 1] < along) i++;
      const t = c[i + 1] > c[i] ? (along - c[i]) / (c[i + 1] - c[i]) : 0;
      const a = leg.coords[i], b = leg.coords[i + 1] ?? a;
      setFix({ lat: a[0] + t * (b[0] - a[0]), lng: a[1] + t * (b[1] - a[1]), speed: 11, t: Date.now() });
    }, 1000);
    return () => clearInterval(id);
  }, [demo, demoSpeed, leg]);

  // Voortgang langs de rit.
  const progress = useMemo(() => {
    if (!fix || !leg || leg.coords.length < 2) return null;
    const p = navProgress(fix, leg.idx, leg.stepAlong, segHint.current);
    // GPS loopt ±1 s achter: afstanden zoveel korter, zodat aanwijzingen en "aangekomen" op tijd komen.
    const v = fix.speed ?? 0;
    const lead = v > 1 && !demo ? Math.min(30, v * (1 + (Date.now() - fix.t) / 1000)) : 0;
    return { ...p, leadM: lead, alongM: p.alongM + lead, distToNextM: Math.max(0, p.distToNextM - lead), remainingM: Math.max(0, p.remainingM - lead) };
  }, [fix, leg, demo]);
  useEffect(() => {
    if (progress) segHint.current = progress.segment;
  }, [progress]);

  // Positie op de weg "vastklikken" en rijrichting bepalen (zoals navigatie-apps).
  const position = useMemo(() => {
    if (!fix) return null;
    // Werkelijke rijrichting: GPS-koers, anders uit de laatste verplaatsing (≥ 6 m).
    const prev = prevFix.current;
    if (!prev || haversineM(prev, fix) >= 6) {
      if (prev) course.current = bearingDeg(prev, fix);
      prevFix.current = { lat: fix.lat, lng: fix.lng };
    }
    const moving = (fix.speed ?? 0) > 1.5 || (fix.speed == null && course.current !== undefined);
    const heading = fix.heading != null && !Number.isNaN(fix.heading) && (fix.speed ?? 0) > 1.5 ? fix.heading : course.current;
    // Rijd je tegen de route in (verkeerde kant op)? Dan niet vastklikken en de kaart niet met de route mee laten draaien.
    const against = !!progress && moving && heading !== undefined && Math.abs(((heading - progress.bearing + 540) % 360) - 180) > 110;
    const onRoad = progress && progress.offRouteM < 30 && !against;
    let bearing = lastBearing.current;
    if (onRoad) bearing = progress!.bearing;
    else if (moving && heading !== undefined) bearing = heading;
    lastBearing.current = bearing;
    return onRoad
      ? { ...progress!.point, bearing, along: progress!.alongM - progress!.leadM, speed: fix.speed }
      : { lat: fix.lat, lng: fix.lng, bearing, along: progress ? progress.alongM - progress.leadM : undefined, speed: fix.speed };
  }, [fix, progress]);

  const step = progress && leg && progress.nextStep >= 0 ? leg.steps[progress.nextStep] : undefined;
  const after = progress && leg && progress.nextStep >= 0 ? leg.steps[progress.nextStep + 1] : undefined;
  const afterGap = progress && leg && after ? leg.stepAlong[progress.nextStep + 1] - leg.stepAlong[progress.nextStep] : Infinity;
  // Witte afslagpijl op de weg zodra de afslag in zicht komt (zoals Apple Kaarten).
  const nextIdx = progress?.nextStep ?? -1;
  const near = !!progress && progress.distToNextM < 400;
  const turn = useMemo(() => {
    if (!leg || nextIdx < 1 || !near) return undefined;
    const s = leg.steps[nextIdx];
    if (!s || s.maneuver === 'arrive' || s.maneuver === 'straight') return undefined;
    const at = leg.stepAlong[nextIdx];
    return sliceRoute(leg.idx, at - 35, at + 30);
  }, [leg, nextIdx, near]);
  // Pas "aangekomen" vlak bij de deur, niet al 50 m ervoor.
  const arrived = !!(fix && next?.lat !== undefined && (haversineM(fix, { lat: next.lat, lng: next.lng! }) < 30 || (progress && progress.remainingM < 25)));
  // Laatste stuk: geen afslagen meer, alleen nog naar het huisnummer.
  const finalApproach = !arrived && !!progress && step?.maneuver === 'arrive' && progress.remainingM < 400;
  const side = useMemo(() => (leg && next?.lat !== undefined ? destinationSide(leg.coords, { lat: next.lat, lng: next.lng! }) : undefined), [leg, next?.lat, next?.lng]);
  const houseNo = next ? [next.houseNumber, next.houseNumberAddition].filter(Boolean).join('-') : '';
  const sideText = side?.side === 'left' ? 'aan je linkerkant' : side?.side === 'right' ? 'aan je rechterkant' : 'recht vooruit';
  const dest = useMemo(
    () => (next?.lat !== undefined ? { lat: next.lat, lng: next.lng!, stopId: next.id, label: houseNo ? `${houseNo}` : `Stop ${next.sequence}` } : undefined),
    [next?.id, next?.lat, next?.lng, houseNo, next?.sequence],
  );

  // Gesproken aanwijzingen: ver, dichtbij en nu.
  useEffect(() => {
    if (!voice || !progress || !step) return;
    const stage = announcementStage(progress.distToNextM, fix?.speed ?? 10);
    if (!stage) return;
    const key = `${progress.nextStep}:${stage}`;
    if (spoken.current.has(key)) return;
    spoken.current.add(key);
    const text = step.maneuver === 'arrive'
      ? `Bestemming${houseNo ? `, nummer ${houseNo.replace('-', ' ')}` : ''}, ${sideText.replace('je ', 'de ')}`
      : maneuverText(step);
    speak(stage === 'now' ? text : `Over ${formatNavDistance(progress.distToNextM).replace(' m', ' meter').replace(' km', ' kilometer')}, ${text.charAt(0).toLowerCase()}${text.slice(1)}`);
  }, [voice, progress, step, fix?.speed, houseNo, sideText]);

  useEffect(() => {
    if (arrived && next && voice && !spoken.current.has(`arrived:${next.id}`)) {
      spoken.current.add(`arrived:${next.id}`);
      speak(`Aangekomen, ${next.street ?? ''} ${houseNo.replace('-', ' ')}, ${sideText.replace('je ', 'de ')}`);
    }
  }, [arrived, next, voice, houseNo, sideText]);

  // Live verkeer: elke 2 min kijken of er een snellere route is (file ontstaan of opgelost), zoals Apple Kaarten.
  const latest = useRef({ fix, leg, progress, next, voice });
  latest.current = { fix, leg, progress, next, voice };
  useEffect(() => {
    if (!leg?.trafficAware || demo) return;
    const id = setInterval(async () => {
      const { fix: f, leg: l, progress: p, next: n, voice: v } = latest.current;
      if (!f || !l || !p || !n || n.lat === undefined || fetching.current || Date.now() - l.fetchedAt < TRAFFIC_RECHECK_MS) return;
      try {
        const cand = await loadLeg(f, n.id, n.lat, n.lng!);
        const currentLeft = l.distanceM > 0 ? l.durationSec * (p.remainingM / l.distanceM) : l.durationSec;
        const saved = currentLeft - cand.durationSec;
        if (saved > 90) {
          setLeg(cand);
          segHint.current = 0;
          spoken.current.clear();
          setNotice(`Snellere route: ${Math.round(saved / 60)} min sneller`);
          if (v) speak(`Snellere route gevonden, ${Math.round(saved / 60)} minuten sneller`);
        } else {
          // Zelfde route houden; alleen de verkeersvertraging bijwerken.
          setLeg((cur) => (cur === l ? { ...l, trafficDelaySec: cand.trafficDelaySec, fetchedAt: Date.now() } : cur));
        }
      } catch {
        /* geen verbinding: volgende keer opnieuw */
      }
    }, 15000);
    return () => clearInterval(id);
  }, [leg?.trafficAware, demo, loadLeg]);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  // Afwijken van de route → snel opnieuw berekenen (zoals Google Maps), in je huidige rijrichting.
  useEffect(() => {
    if (!progress || !fix || !next || next.lat === undefined || leg?.mock || demo) return;
    const now = Date.now();
    const threshold = 25 + Math.min(40, fix.accuracy ?? 0);
    const off = progress.offRouteM > threshold;
    // Verkeerde kant op: rijden tegen de routerichting in (na de eerste 15 s van een nieuwe route).
    const moving = (fix.speed ?? 0) > 2 || (fix.speed == null && course.current !== undefined);
    const against = moving && course.current !== undefined && Math.abs(((course.current - progress.bearing + 540) % 360) - 180) > 120 && now - (leg?.fetchedAt ?? 0) > 15_000;
    if (!off) offSince.current = null;
    else offSince.current ??= now;
    if (!against) wrongSince.current = null;
    else wrongSince.current ??= now;
    const due =
      (off && (now - offSince.current! > 2500 || progress.offRouteM > threshold * 2.5)) ||
      (against && now - wrongSince.current! > 4000);
    if (!due || now - lastReroute.current < 6000 || fetching.current) return;
    lastReroute.current = now;
    offSince.current = null;
    wrongSince.current = null;
    setRerouting(true);
    if (voice) speak('Route wordt herberekend');
    const heading = fix.heading != null && !Number.isNaN(fix.heading) && (fix.speed ?? 0) > 1.5 ? fix.heading : course.current;
    void fetchLeg(fix, next.id, next.lat, next.lng!, heading);
  }, [progress, fix, next, leg?.mock, leg?.fetchedAt, demo, voice, fetchLeg]);

  // Flitsers (vaste flitspalen + trajectcontroles uit OpenStreetMap), zoals Flitsmeister.
  const [cams, setCams] = useState<CameraOnRoute[]>([]);
  useEffect(() => {
    if (!leg) return;
    let alive = true;
    const pts = leg.coords.filter((_, i) => i % 10 === 0 || i === leg.coords.length - 1).map(([lat, lng]) => ({ lat, lng }));
    void Promise.all(
      cameraTiles(pts).map((t) =>
        fetch(`/api/cameras?t=${t}`)
          .then((r) => (r.ok ? r.json() : { cameras: [] }))
          .then((j: { cameras?: SpeedCamera[] }) => j.cameras ?? [])
          .catch(() => [] as SpeedCamera[]),
      ),
    ).then((lists) => alive && setCams(camerasOnRoute(leg.idx, lists.flat())));
    return () => {
      alive = false;
    };
  }, [leg?.idx]); // eslint-disable-line react-hooks/exhaustive-deps
  const camList = useMemo(() => cams.map((c) => c.camera), [cams]);
  const cam = progress ? nextCamera(cams, progress.alongM, 800) : undefined;
  // In een trajectcontrole: laatst gepasseerde trajectpunt is een begin.
  const inSection = useMemo(() => {
    if (!progress) return undefined;
    let cur: CameraOnRoute | undefined;
    for (const c of cams) {
      if (c.alongM > progress.alongM) break;
      if (c.camera.kind === 'section_start') cur = c;
      if (c.camera.kind === 'section_end') cur = undefined;
    }
    return cur;
  }, [cams, progress]);
  useEffect(() => {
    if (!cam || !voice || cam.distM > 500) return;
    const key = `cam:${cam.camera.id}`;
    if (spoken.current.has(key)) return;
    spoken.current.add(key);
    const what = cam.camera.kind === 'section_start' ? 'Begin trajectcontrole' : cam.camera.kind === 'section_end' ? 'Einde trajectcontrole' : 'Flitser';
    speak(`${what} over ${Math.max(50, Math.round(cam.distM / 50) * 50)} meter${cam.camera.maxspeed ? `, maximaal ${cam.camera.maxspeed}` : ''}`);
  }, [cam, voice]);

  // Openstaande stops met afstand vanaf je positie (voor het stops-paneel en "in de buurt").
  const openList = useMemo(() => {
    if (!route) return [];
    return remainingStops(route)
      .filter((s) => s.lat !== undefined && s.geocodeStatus !== 'failed')
      .map((s) => ({ stop: s, distM: fix ? haversineM(fix, { lat: s.lat!, lng: s.lng! }) : undefined }));
  }, [route, fix]);
  const nearby = useMemo(() => openList.filter((x) => x.stop.id !== next?.id && x.distM !== undefined && x.distM < 250), [openList, next?.id]);
  const [sortNear, setSortNear] = useState(false);
  const goNow = (stopId: string) => {
    if (!route) return;
    prioritize(route.id, stopId);
    setLeg(null);
    setShowStops(false);
    setFollow(true);
    setOverview(false);
    // Tijden van de rest bijwerken vanaf hier (volgorde van de rest blijft zoveel mogelijk staan).
    if (fix) void reoptimize(route.id, { lat: fix.lat, lng: fix.lng }).catch(() => undefined);
  };
  const dropStop = (stopId: string, label: string) => {
    if (!route || !confirm(`${label} uit de rit verwijderen?`)) return;
    removeStop(route.id, stopId);
    if (stopId === next?.id) setLeg(null);
  };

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
  // Live tijden: volgende stop op de echte aankomsttijd (live verkeer), daarna rijtijden + geleerde tijd per stop.
  const sched = next.id === '__end' ? undefined : liveSchedule(route, { nextStopId: next.id, nextArrival: remainingSec !== undefined ? eta : undefined, defaultServiceSec: settings.defaultServiceTimeSec });
  const finishAt = next.id === '__end' ? eta : sched?.finish;
  const speedKmh = fix?.speed != null && fix.speed >= 0 ? Math.round(fix.speed * 3.6) : null;
  // Maximumsnelheid op dit stuk weg (TomTom), zoals Google Maps; rood bij duidelijk te hard.
  const limitKmh = progress ? speedLimitAt(leg?.speedLimits, progress.segment) : undefined;
  const tooFast = limitKmh !== undefined && speedKmh !== null && speedKmh > limitKmh + 4;


  const complete = async (status: 'delivered' | 'not_home' | 'retry') => {
    if (next.id === '__end') {
      setEndReached(true);
      return;
    }
    await setStatus(route.id, next.id, status);
    setLeg(null);
    setFollow(true);
    setOverview(false);
  };

  return (
    <div className={`fixed inset-0 overflow-hidden bg-ink-900 ${night ? 'dark' : ''}`}>
      <NavMap
        route={route}
        leg={leg?.coords}
        legLength={leg?.idx.total}
        position={position}
        turn={turn}
        follow={follow && !overview}
        overview={overview}
        onUserMove={() => setFollow(false)}
        night={night}
        dest={dest}
        cameras={camList}
        approachM={progress?.remainingM}
        insets={{ top: finalApproach ? 190 : 150, bottom: 190 }}
      />

      {/* Instructiekaart zoals Apple Kaarten: donker, grote pijl met kruispunt, afstand, straat, rijstroken, "Dan" */}
      <div className="absolute inset-x-2 top-[max(8px,env(safe-area-inset-top))] z-10 space-y-1.5">
        <div className="overflow-hidden rounded-[22px] bg-[#1c1c1e]/95 text-white shadow-2xl ring-1 ring-white/10 backdrop-blur">
          <div className="flex items-center gap-3 px-4 py-3">
            <ManeuverIcon kind={arrived ? 'arrive' : finalApproach ? (side?.side === 'left' ? 'slight-left' : side?.side === 'right' ? 'slight-right' : 'arrive') : step?.maneuver} junction={arrived || finalApproach ? undefined : step?.junction} size={64} className="shrink-0" />
            <div className="min-w-0 flex-1">
              {arrived ? (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-[28px] font-bold leading-none">Aangekomen</span>
                    {houseNo && <span className="shrink-0 whitespace-nowrap rounded-lg bg-[#ff3b30] px-2 py-1 text-[20px] font-extrabold leading-none">{houseNo}</span>}
                  </div>
                  <div className="mt-1 truncate text-[17px] font-semibold text-white/70">{side?.side === 'left' ? '← links' : side?.side === 'right' ? 'rechts →' : ''} {next.street ?? next.formattedAddress}</div>
                </>
              ) : finalApproach && progress ? (
                <>
                  <div className="flex items-baseline gap-3">
                    <span className="text-[34px] font-bold leading-none tracking-tight">{formatNavDistance(progress.remainingM)}</span>
                    <span className="truncate text-[17px] font-semibold text-white/70">{next.street ?? 'Bestemming'}</span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <span className="shrink-0 whitespace-nowrap rounded-lg bg-[#ff3b30] px-2.5 py-1 text-[26px] font-extrabold leading-none">{houseNo || `Stop ${next.sequence}`}</span>
                    <span className="text-[19px] font-semibold">{side?.side === 'left' ? '← links' : side?.side === 'right' ? 'rechts →' : '↑ vooruit'}</span>
                  </div>
                </>
              ) : step && progress ? (
                <>
                  <div className="text-[34px] font-bold leading-none tracking-tight">{formatNavDistance(progress.distToNextM)}</div>
                  <div className="mt-1 truncate text-[22px] font-semibold leading-tight">{step.maneuver === 'arrive' ? (next.street ?? 'Bestemming') : step.street ?? maneuverText(step)}</div>
                </>
              ) : (
                <div className="text-xl font-semibold">{leg ? 'Volg de route' : legError ? 'Geen route' : 'Route berekenen…'}</div>
              )}
            </div>
          </div>
          {!arrived && step?.lanes && step.lanes.length > 1 && progress && progress.distToNextM < 600 && (
            <LaneGuide lanes={step.lanes} className="border-t border-white/10 bg-black/30 py-1.5" />
          )}
          {finalApproach && progress && progress.remainingM < 150 && (
            <div className="h-2 bg-white/10" aria-label="Afstand tot het adres">
              <div className="h-full bg-[#ff3b30] transition-[width] duration-700" style={{ width: `${Math.round((1 - progress.remainingM / 150) * 100)}%` }} />
            </div>
          )}
          {after && afterGap < 350 && !arrived && !finalApproach && after.maneuver !== 'straight' && (
            <div className="flex items-center gap-2 border-t border-white/10 bg-black/40 px-4 py-1.5 text-[15px] font-semibold text-white/85">
              Dan <ManeuverIcon kind={after.maneuver} junction={after.junction} size={24} /> <span className="truncate">{after.street ?? ''}</span>
            </div>
          )}
        </div>
        {(cam || inSection) && !arrived && (
          <div className={`flex w-fit items-center gap-2 rounded-full px-3 py-1.5 text-sm font-bold text-black shadow-lg ${cam && cam.distM < 300 ? 'bg-[#ff9f0a]' : 'bg-[#ffd60a]'}`}>
            <span aria-hidden>📷</span>
            {cam
              ? `${cam.camera.kind === 'section_start' ? 'Begin traject' : cam.camera.kind === 'section_end' ? 'Einde traject' : 'Flitser'} · ${formatNavDistance(cam.distM)}`
              : 'Trajectcontrole'}
            {(cam?.camera.maxspeed ?? inSection?.camera.maxspeed) && (
              <span className="flex h-6 w-6 items-center justify-center rounded-full border-[3px] border-[#e30613] bg-white text-[10px] font-extrabold">{cam?.camera.maxspeed ?? inSection?.camera.maxspeed}</span>
            )}
          </div>
        )}
        {rerouting && <div className="w-fit rounded-full bg-[#2f7cf6] px-3 py-1.5 text-sm font-semibold text-white shadow-lg">↻ Route herberekenen…</div>}
        {nearby.length > 0 && !arrived && (
          <button onClick={() => { setSortNear(true); setShowStops(true); }} className="flex w-fit items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-ink-900 shadow-lg dark:bg-[#2c2c2e] dark:text-white">
            <MapPin size={15} className="text-[#2f7cf6]" /> {nearby.length} {nearby.length === 1 ? 'stop' : 'stops'} in de buurt
          </button>
        )}
        {notice && <div className="w-fit rounded-full bg-[#0b7a43] px-3 py-1.5 text-sm font-semibold text-white shadow-lg">⚡ {notice}</div>}
        {(gpsError || legError) && <div className="rounded-xl bg-red-950/90 px-3 py-2 text-sm text-red-200">{gpsError ?? `${legError} Gebruik eventueel externe navigatie.`}</div>}
        {leg?.mock && <div className="rounded-xl bg-amber-950/90 px-3 py-2 text-xs text-amber-200">Mockmodus: geen echte rijroute beschikbaar.</div>}
        {demo && <div className="w-fit rounded-full bg-black/60 px-3 py-1 text-xs text-white/80">Demo-rit (gesimuleerde GPS)</div>}
      </div>

      {/* Knoppen rechts */}
      <div className="absolute right-3 z-10 flex flex-col gap-2" style={{ bottom: arrived ? 300 : 200 }}>
        <button onClick={() => setVoice((v) => !v)} className="rounded-full bg-white p-3 text-ink-900 shadow-xl dark:bg-[#2c2c2e] dark:text-white" aria-label="Spraak aan/uit">
          {voice ? <Volume2 size={20} /> : <VolumeX size={20} />}
        </button>
        <button onClick={() => { setSortNear(false); setShowStops(true); }} className="rounded-full bg-white p-3 text-ink-900 shadow-xl dark:bg-[#2c2c2e] dark:text-white" aria-label="Stops beheren">
          <ListOrdered size={20} />
        </button>
        <button onClick={() => setOverview((o) => !o)} className={`rounded-full p-3 shadow-xl ${overview ? 'bg-[#2f7cf6] text-white' : 'bg-white text-ink-900 dark:bg-[#2c2c2e] dark:text-white'}`} aria-label="Overzicht">
          <List size={20} />
        </button>
      </div>
      {(!follow || overview) && (
        <button
          onClick={() => {
            setFollow(true);
            setOverview(false);
          }}
          className="absolute left-3 z-10 flex items-center gap-2 rounded-full bg-white px-4 py-2.5 font-semibold text-[#2f7cf6] shadow-xl dark:bg-[#2c2c2e] dark:text-[#64a8ff]"
          style={{ bottom: arrived ? 300 : 200 }}
        >
          <LocateFixed size={18} /> Hercentreren
        </button>
      )}
      {(speedKmh !== null || limitKmh !== undefined) && follow && !overview && !arrived && (
        <div className="absolute left-3 z-10 flex items-end gap-1.5" style={{ bottom: 200 }}>
          {limitKmh !== undefined && (
            <div className="flex h-14 w-14 items-center justify-center rounded-full border-[5px] border-[#e30613] bg-white text-xl font-extrabold text-black shadow-xl" aria-label={`Maximumsnelheid ${limitKmh}`}>
              {limitKmh}
            </div>
          )}
          {speedKmh !== null && (
            <div className={`flex h-14 w-14 flex-col items-center justify-center rounded-full border-2 text-white shadow-xl ${tooFast ? 'border-white bg-[#e30613]' : 'border-white/80 bg-ink-900/85'}`}>
              <span className="text-lg font-bold leading-none">{speedKmh}</span>
              <span className={`text-[9px] ${tooFast ? 'text-white' : 'text-white/60'}`}>km/u</span>
            </div>
          )}
        </div>
      )}

      {showStops && (
        <div className="absolute inset-0 z-30 flex flex-col justify-end bg-black/40" onClick={() => setShowStops(false)}>
          <div className="max-h-[75dvh] overflow-hidden rounded-t-3xl bg-white text-ink-900 shadow-2xl dark:bg-[#1c1c1e] dark:text-white" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 border-b border-black/10 px-4 py-3 dark:border-white/10">
              <div className="flex-1 text-lg font-bold">Stops ({openList.length})</div>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-black/5 p-0.5 text-xs dark:bg-white/10">
                {([[false, 'Volgorde'], [true, 'Dichtbij']] as const).map(([v, l]) => (
                  <button key={l} onClick={() => setSortNear(v)} className={`rounded-md px-2.5 py-1 ${sortNear === v ? 'bg-white font-semibold shadow dark:bg-white/20' : 'text-black/55 dark:text-white/55'}`}>{l}</button>
                ))}
              </div>
              <button onClick={() => setShowStops(false)} className="rounded-full bg-black/5 p-2 dark:bg-white/10" aria-label="Sluiten"><X size={18} /></button>
            </div>
            <ul className="max-h-[62dvh] divide-y divide-black/5 overflow-y-auto pb-[env(safe-area-inset-bottom)] dark:divide-white/10">
              {(sortNear ? [...openList].sort((a, b) => (a.distM ?? 1e9) - (b.distM ?? 1e9)) : openList).map(({ stop: s, distM }) => {
                const label = s.formattedAddress ?? s.rawAddress;
                const isNext = s.id === next?.id;
                return (
                  <li key={s.id} className={`flex items-center gap-3 px-4 py-2.5 ${isNext ? 'bg-[#2f7cf6]/10' : ''}`}>
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${isNext ? 'bg-[#2f7cf6] text-white' : 'bg-black/5 dark:bg-white/10'}`}>{s.sequence}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] font-semibold">{label}</div>
                      <div className="text-xs text-black/50 dark:text-white/50">{[isNext ? 'Nu onderweg' : distM !== undefined ? `${formatNavDistance(distM)} hiervandaan` : '', sched?.etas.get(s.id) ? `±${formatClock(sched.etas.get(s.id)!)}` : ''].filter(Boolean).join(' · ')}</div>
                    </div>
                    {!isNext && (
                      <button onClick={() => goNow(s.id)} className="rounded-full bg-[#2f7cf6] px-3 py-1.5 text-sm font-semibold text-white">Nu</button>
                    )}
                    <button onClick={() => dropStop(s.id, label)} className="rounded-full p-2 text-black/35 hover:text-red-500 dark:text-white/40" aria-label={`Verwijder ${label}`}><Trash2 size={18} /></button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      {/* Onderbalk: aankomsttijd zoals Google/Apple, plus afleveren */}
      <div className="absolute inset-x-0 bottom-0 z-10 rounded-t-3xl bg-white dark:bg-[#1c1c1e] dark:text-white px-4 pb-[max(14px,env(safe-area-inset-bottom))] pt-3 text-ink-900 shadow-[0_-8px_30px_rgba(0,0,0,0.35)]">
        <div className="flex items-center gap-3">
          <Link href="/" className="rounded-full bg-black/5 dark:bg-white/10 p-2.5" aria-label="Navigatie stoppen"><X size={22} /></Link>
          <div className="min-w-0 flex-1 text-center">
            <div className="text-2xl font-extrabold text-[#0b7a43] dark:text-[#30d158]">{remainingSec !== undefined ? formatDuration(remainingSec) : '—'}</div>
            <div className="text-sm text-black/55 dark:text-white/55">
              {remainingM !== undefined ? formatNavDistance(remainingM) : ''}{eta ? ` · ${formatClock(eta)}` : ''}
            </div>
            {leg?.trafficAware && (
              <div className={`text-xs font-medium ${leg.trafficDelaySec > 60 ? 'text-amber-600 dark:text-amber-400' : 'text-[#0b7a43] dark:text-[#30d158]'}`}>
                {leg.trafficDelaySec > 60 ? `Live verkeer · +${Math.round(leg.trafficDelaySec / 60)} min file` : 'Live verkeer · geen files'}
              </div>
            )}
          </div>
          <button onClick={() => setShowList((v) => !v)} className="rounded-full bg-black/5 dark:bg-white/10 p-2.5" aria-label="Stop-details"><ExternalLink size={20} /></button>
        </div>
        <div className="mt-2 truncate text-center text-sm font-medium text-black/70 dark:text-white/75">
          Stop {next.sequence} van {route.stops.length} · {next.formattedAddress ?? next.rawAddress}
        </div>
        {later.length > 0 && (
          <div className="mt-0.5 truncate text-center text-xs text-black/50 dark:text-white/50">
            Daarna: {[later[0].street, [later[0].houseNumber, later[0].houseNumberAddition].filter(Boolean).join('-')].filter(Boolean).join(' ') || later[0].rawAddress}
            {' · '}nog {later.length + 1} stops{finishAt ? ` · klaar ±${formatClock(finishAt)}` : ''}
          </div>
        )}
        {next.notes && <div className="mt-1 truncate text-center text-sm text-amber-700">📝 {next.notes}</div>}
        {next.id === '__end' ? (
          <button className="btn mt-3 w-full bg-[#0b7a43] py-4 text-xl text-white" onClick={() => complete('delivered')}><Check size={24} /> RIT AFGEROND</button>
        ) : arrived ? (
          <div className="mt-3 space-y-2">
            <button className="btn w-full bg-[#0b7a43] py-4 text-xl text-white" onClick={() => complete('delivered')}><Check size={24} /> AFGELEVERD</button>
            <div className="grid grid-cols-2 gap-2">
              <button className="btn bg-black/5 dark:bg-white/10 py-2.5 text-sm" onClick={() => complete('not_home')}>Niet thuis</button>
              <button className="btn bg-black/5 dark:bg-white/10 py-2.5 text-sm" onClick={() => complete('retry')}>Overslaan</button>
            </div>
          </div>
        ) : (
          <button className="btn mt-2 w-full bg-black/5 dark:bg-white/10 py-2.5 text-sm font-semibold" onClick={() => complete('delivered')}><Check size={16} /> Al afgeleverd</button>
        )}
        {showList && (
          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-black/10 pt-3 dark:border-white/10">
            <button className="btn bg-black/5 dark:bg-white/10 py-2.5 text-sm" onClick={() => next.lat !== undefined && openExternal('google', { lat: next.lat, lng: next.lng! })}>Google Maps</button>
            <button className="btn bg-black/5 dark:bg-white/10 py-2.5 text-sm" onClick={() => next.lat !== undefined && openExternal('apple', { lat: next.lat, lng: next.lng! })}>Apple Kaarten</button>
            <Link href="/deliveries" className="btn col-span-2 bg-black/5 dark:bg-white/10 py-2.5 text-sm">Alle leveringen & afleverbewijs</Link>
          </div>
        )}
      </div>
    </div>
  );
}
