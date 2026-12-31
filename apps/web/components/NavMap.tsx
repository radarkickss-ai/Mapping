'use client';
import { bearingDeg, buildRouteIndex, pointAlong, relativeAngle, STATUS_COLORS, type Route, type RouteIndex } from '@swiftroute/core';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { addNightBuildings3d, brightenDarkRoads } from '@/lib/mapstyle';
import { addTrafficLayer } from '@/lib/traffic';

export interface NavPosition {
  lat: number;
  lng: number;
  bearing: number;
  /** Afstand langs de rit (m), voor het grijze gereden deel. */
  along?: number;
  /** Snelheid (m/s): sneller rijden = verder uitzoomen, zoals Apple Kaarten. */
  speed?: number | null;
}

export interface NavMapProps {
  route?: Route;
  /** Volledige rit naar de huidige bestemming [lat, lng]. */
  leg?: [number, number][];
  /** Totale lengte van de rit (m). */
  legLength?: number;
  /** Positie (bij voorkeur op de route vastgeklikt), rijrichting en afgelegde afstand. Wordt vloeiend geanimeerd. */
  position?: NavPosition | null;
  /** Stuk route rond de volgende afslag: witte pijl op de weg. */
  turn?: [number, number][];
  /** Camera volgt de bestuurder (rijrichting boven, gekanteld). Uit = overzicht. */
  follow: boolean;
  /** Toon de hele rit in één beeld (knop "overzicht"). */
  overview?: boolean;
  onUserMove?: () => void;
  /** Bestemming (huidige stop): speld met huisnummer op het exacte adres. */
  dest?: { lat: number; lng: number; label: string; stopId: string };
  /** Resterende meters tot de bestemming: bij naderen inzoomen en de kaart rustiger maken. */
  approachM?: number;
  /** Flitsers op de route (icoon op de kaart). */
  cameras?: { id: string; lat: number; lng: number }[];
  night?: boolean;
  /** Ruimte die de balken boven/onder innemen (px). */
  insets?: { top: number; bottom: number };
}

const STYLE_DAY = process.env.NEXT_PUBLIC_NAV_STYLE_DAY || 'https://tiles.openfreemap.org/styles/liberty';
const STYLE_NIGHT = process.env.NEXT_PUBLIC_NAV_STYLE_NIGHT || 'https://tiles.openfreemap.org/styles/dark';
const BLUE = '#2f7cf6', BLUE_DARK = '#0b3d91', GRAY = '#9aa4b2', GRAY_DARK = '#6b7280';
const PITCH = 58;

// Zie scripts/copy-maplibre-worker.mjs.
if (typeof window !== 'undefined') maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');

const toLngLat = (c: [number, number]): [number, number] => [c[1], c[0]];
const empty = { type: 'FeatureCollection' as const, features: [] };

/** Zoomniveau op snelheid: in de stad dichtbij, op de snelweg verder vooruit kijken. */
const zoomFor = (speed?: number | null) => {
  const kmh = Math.max(0, (speed ?? 0) * 3.6);
  return 17.4 - Math.min(1.8, Math.max(0, kmh - 30) / 50);
};

const bearingOf = (a: [number, number], b: [number, number]) => {
  const r = Math.PI / 180;
  const y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r);
  const x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r);
  return Math.atan2(y, x) / r;
};

/** Pijlpunt voor de afslagpijl op de weg (als afbeelding in de kaart). */
function arrowHead(): { width: number; height: number; data: Uint8Array } {
  const s = 64;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  g.beginPath();
  g.moveTo(s / 2, 4);
  g.lineTo(s - 6, s - 10);
  g.lineTo(6, s - 10);
  g.closePath();
  g.fillStyle = '#ffffff';
  g.strokeStyle = '#1f2937';
  g.lineWidth = 5;
  g.lineJoin = 'round';
  g.stroke();
  g.fill();
  return { width: s, height: s, data: new Uint8Array(g.getImageData(0, 0, s, s).data.buffer) };
}

/**
 * Navigatiekaart zoals Apple Kaarten / Google Maps: vectorkaart die meedraait met de rijrichting,
 * gekanteld (3D), de bestuurder onderin beeld. Positie en camera worden elk beeldje (60 fps)
 * tussen GPS-metingen in geïnterpoleerd, zodat niets schokt.
 */
export default function NavMap({ route, leg, legLength, position, turn, follow, overview, onUserMove, night, dest, approachM, cameras, insets = { top: 140, bottom: 160 } }: NavMapProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const puck = useRef<maplibregl.Marker | null>(null);
  const stopMarkers = useRef<maplibregl.Marker[]>([]);
  const [loaded, setLoaded] = useState(false);
  const programmatic = useRef(false);

  // Animatiestatus in refs: geen React-renders per beeldje.
  const anim = useRef({
    from: { lat: 0, lng: 0, bearing: 0 } as NavPosition,
    to: { lat: 0, lng: 0, bearing: 0 } as NavPosition,
    start: 0,
    dur: 1000,
    lastFix: 0,
    shown: null as NavPosition | null,
    zoom: 17.4,
    resumeAt: 0,
    lastFrame: 0,
  });
  const followRef = useRef(follow);
  const insetsRef = useRef(insets);
  const totalRef = useRef(legLength ?? 0);
  // Route-index voor de voorspelde positie langs de weg.
  const legIdx = useMemo<RouteIndex | null>(() => (leg && leg.length > 1 ? buildRouteIndex(leg) : null), [leg]);
  const idxRef = useRef(legIdx);
  idxRef.current = legIdx;
  const lastFrac = useRef(-1);
  const approachRef = useRef(approachM);
  approachRef.current = approachM;
  const destMarker = useRef<maplibregl.Marker | null>(null);
  insetsRef.current = insets;
  totalRef.current = legLength ?? 0;

  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({
      container: el.current,
      style: night ? STYLE_NIGHT : STYLE_DAY,
      center: position ? [position.lng, position.lat] : [4.9, 52.37],
      zoom: 16,
      pitch: 55,
      attributionControl: { compact: true },
    });
    map.current = m;
    m.on('load', () => {
      // Rustige kaart tijdens het rijden: geen winkels, horeca en andere POI's.
      for (const l of m.getStyle().layers ?? []) {
        if (/poi|aerodrome|airport/i.test(l.id) && l.type === 'symbol') m.setLayoutProperty(l.id, 'visibility', 'none');
      }
      if (night) brightenDarkRoads(m);
      // Eén lijn met kleurverloop: gereden deel grijs, rest blauw. Het omslagpunt schuift elk beeldje mee met de pijl.
      m.addSource('leg', { type: 'geojson', data: empty, lineMetrics: true });
      const width = (a: number, b: number) => ['interpolate', ['linear'], ['zoom'], 12, a, 18, b] as unknown as number;
      m.addLayer({ id: 'leg-casing', type: 'line', source: 'leg', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': width(7, 22), 'line-gradient': ['step', ['line-progress'], GRAY_DARK, 0.000001, BLUE_DARK] } });
      m.addLayer({ id: 'leg-line', type: 'line', source: 'leg', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': width(5, 16), 'line-gradient': ['step', ['line-progress'], GRAY, 0.000001, BLUE] } });
      // Stippellijn van het eindpunt op de weg naar de deur.
      m.addSource('dest-link', { type: 'geojson', data: empty });
      m.addLayer({ id: 'dest-link', type: 'line', source: 'dest-link', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 3, 'line-dasharray': [0.5, 2], 'line-opacity': 0.9 } });
      // Witte afslagpijl op de weg, zoals Apple Kaarten.
      m.addImage('sr-arrowhead', arrowHead());
      m.addSource('turn', { type: 'geojson', data: empty });
      m.addSource('turn-head', { type: 'geojson', data: empty });
      m.addLayer({ id: 'turn-casing', type: 'line', source: 'turn', layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': '#1f2937', 'line-width': width(5, 15) } });
      m.addLayer({ id: 'turn-line', type: 'line', source: 'turn', layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': width(3, 10) } });
      m.addLayer({
        id: 'turn-head',
        type: 'symbol',
        source: 'turn-head',
        layout: {
          'icon-image': 'sr-arrowhead',
          'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.35, 18, 0.85] as unknown as number,
          'icon-rotate': ['get', 'bearing'] as unknown as number,
          'icon-rotation-alignment': 'map',
          'icon-pitch-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
      if (night) addNightBuildings3d(m, 'leg-casing');
      void addTrafficLayer(m, 'leg-casing', night);
      setLoaded(true);
    });
    const userMove = () => {
      if (!programmatic.current) onUserMove?.();
    };
    m.on('dragstart', userMove);
    m.on('zoomstart', (e: unknown) => (e as { originalEvent?: unknown }).originalEvent && userMove());
    m.on('rotatestart', (e: unknown) => (e as { originalEvent?: unknown }).originalEvent && userMove());
    return () => {
      m.remove();
      map.current = null;
      puck.current = null;
      setLoaded(false);
    };
    // Stijl wisselt bij dag/nacht: kaart opnieuw opbouwen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [night]);

  // Routelijn.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const coords = (leg ?? []).map(toLngLat);
    (m.getSource('leg') as maplibregl.GeoJSONSource).setData(coords.length > 1 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } } : empty);
    lastFrac.current = -1;
  }, [leg, loaded]);

  // Afslagpijl op de weg.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const line = (turn ?? []).map(toLngLat);
    if (line.length < 2) {
      (m.getSource('turn') as maplibregl.GeoJSONSource).setData(empty);
      (m.getSource('turn-head') as maplibregl.GeoJSONSource).setData(empty);
      return;
    }
    const end = line[line.length - 1];
    (m.getSource('turn') as maplibregl.GeoJSONSource).setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } });
    (m.getSource('turn-head') as maplibregl.GeoJSONSource).setData({ type: 'Feature', properties: { bearing: bearingOf(line[line.length - 2], end) }, geometry: { type: 'Point', coordinates: end } });
  }, [turn, loaded]);

  // Genummerde stops.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    stopMarkers.current.forEach((mk) => mk.remove());
    stopMarkers.current = [];
    const open = (route?.stops ?? []).filter((s) => s.lat !== undefined && ['pending', 'en_route', 'retry'].includes(s.status));
    for (const s of open) {
      if (s.id === dest?.stopId) continue;
      const d = document.createElement('div');
      const current = s.status === 'en_route';
      d.className = 'sr-marker';
      d.style.cssText = `width:${current ? 34 : 26}px;height:${current ? 34 : 26}px;background:${STATUS_COLORS[s.status]};`;
      d.textContent = String(s.sequence);
      stopMarkers.current.push(new maplibregl.Marker({ element: d }).setLngLat([s.lng!, s.lat!]).addTo(m));
    }
  }, [route, loaded, dest?.stopId]);

  // Bestemming: grote speld met huisnummer precies op het adres, plus stippellijn vanaf de weg.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    destMarker.current?.remove();
    destMarker.current = null;
    const link = m.getSource('dest-link') as maplibregl.GeoJSONSource | undefined;
    if (!dest) {
      link?.setData(empty);
      return;
    }
    const d = document.createElement('div');
    d.className = 'sr-dest';
    d.innerHTML = `<div class="sr-dest-label"></div><div class="sr-dest-pin"></div>`;
    (d.firstChild as HTMLElement).textContent = dest.label;
    destMarker.current = new maplibregl.Marker({ element: d, anchor: 'bottom' }).setLngLat([dest.lng, dest.lat]).addTo(m);
    const end = leg?.[leg.length - 1];
    link?.setData(end ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [toLngLat(end), [dest.lng, dest.lat]] } } : empty);
  }, [dest, leg, loaded]);

  // Flitsers als geel icoon op de kaart.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded || !cameras?.length) return;
    const markers = cameras.map((c) => {
      const d = document.createElement('div');
      d.className = 'sr-cam';
      d.textContent = '📷';
      return new maplibregl.Marker({ element: d }).setLngLat([c.lng, c.lat]).addTo(m);
    });
    return () => markers.forEach((mk) => mk.remove());
  }, [cameras, loaded]);

  // Filekleuren weg op het laatste stuk: rustige kaart om het juiste huis te vinden.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded || !m.getLayer('traffic')) return;
    m.setLayoutProperty('traffic', 'visibility', approachM !== undefined && approachM < 400 ? 'none' : 'visible');
  }, [approachM, loaded]);

  // Nieuwe GPS-meting: animeer van de getoonde positie naar de nieuwe, over de tijd tussen twee metingen.
  useEffect(() => {
    if (!position) return;
    const a = anim.current;
    const now = performance.now();
    const gap = a.lastFix ? now - a.lastFix : 1000;
    a.lastFix = now;
    a.from = a.shown ?? position;
    // Nieuwe rit (along springt terug): grijs deel niet terug laten animeren.
    if (position.along !== undefined && a.from.along !== undefined && position.along < a.from.along - 50) a.from = { ...a.from, along: position.along };
    if (a.shown && position.along !== undefined && a.shown.along !== undefined && position.along < a.shown.along - 50) a.shown = { ...a.shown, along: position.along };
    a.to = position;
    a.start = now;
    a.dur = Math.min(2000, Math.max(250, gap * 1.1));
    if (!a.shown) a.shown = position;
  }, [position]);

  // Volgen weer aan: eerst rustig terugvliegen, daarna neemt de animatielus het over.
  useEffect(() => {
    followRef.current = follow;
    const m = map.current;
    const s = anim.current.shown;
    if (!m || !follow || !s) return;
    programmatic.current = true;
    m.easeTo({ center: [s.lng, s.lat], bearing: s.bearing, pitch: PITCH, zoom: anim.current.zoom, padding: { top: insets.top + 120, bottom: insets.bottom, left: 0, right: 0 }, duration: 600 });
    anim.current.resumeAt = performance.now() + 650;
    m.once('moveend', () => (programmatic.current = false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [follow]);

  // Animatielus: elk beeldje pijl, camera en grijs/blauw-grens bijwerken.
  useEffect(() => {
    if (!loaded) return;
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const m = map.current;
      const a = anim.current;
      if (!m || !a.shown) return;
      const now = performance.now();
      // Voorspellen waar je NU bent (zoals Google/Apple): laatste meting + snelheid × verstreken tijd
      // + GPS-vertraging (±0,6 s). Op de route langs de weg, anders rechtdoor in je rijrichting.
      const LATENCY = 0.6;
      const dtFix = Math.min(2.5, (now - a.start) / 1000 + LATENCY);
      const v = a.to.speed ?? 0;
      const idx = idxRef.current;
      let target: NavPosition = a.to;
      if (v > 1 && a.to.along !== undefined && idx && idx.total > 0) {
        const along = Math.min(idx.total, a.to.along + Math.min(45, v * dtFix));
        const [lat, lng] = pointAlong(idx, along);
        const [lat2, lng2] = pointAlong(idx, Math.min(idx.total, along + 8));
        const brg = along < idx.total - 1 ? bearingDeg({ lat, lng }, { lat: lat2, lng: lng2 }) : a.to.bearing;
        target = { lat, lng, bearing: brg, along, speed: v };
      } else if (v > 1) {
        const d = Math.min(45, v * dtFix);
        const r = (a.to.bearing * Math.PI) / 180;
        target = { ...a.to, lat: a.to.lat + (d * Math.cos(r)) / 111_320, lng: a.to.lng + (d * Math.sin(r)) / (111_320 * Math.cos((a.to.lat * Math.PI) / 180)) };
      }
      const prevShown = a.shown;
      // Niet terugdeinzen als een nieuwe meting net achter de voorspelling ligt.
      if (target.along !== undefined && prevShown.along !== undefined && target.along < prevShown.along && prevShown.along - target.along < 15 && v > 1) target = { ...prevShown, bearing: target.bearing };
      // Vloeiend naar het doel (tijdconstante ±0,2 s): geen schokken, maar ook geen achterstand.
      const dtFrame = Math.min(0.1, (now - (a.lastFrame || now)) / 1000);
      a.lastFrame = now;
      const k = 1 - Math.exp(-dtFrame / 0.2);
      const lerp = (x: number, y: number) => x + (y - x) * k;
      const jump = Math.abs(prevShown.lat - target.lat) + Math.abs(prevShown.lng - target.lng) > 0.002; // >±150 m: direct
      const s: NavPosition = jump
        ? target
        : {
            lat: lerp(prevShown.lat, target.lat),
            lng: lerp(prevShown.lng, target.lng),
            bearing: prevShown.bearing + relativeAngle(target.bearing, prevShown.bearing) * Math.min(1, k * 0.8),
            along: target.along !== undefined ? lerp(prevShown.along ?? target.along, target.along) : undefined,
            speed: target.speed,
          };
      a.shown = s;
      // Laatste stuk naar het adres: inzoomen zodat je de huizen ziet.
      const ap = approachRef.current;
      const targetZoom = ap !== undefined && ap < 180 ? 18.5 : zoomFor(s.speed);
      a.zoom += (targetZoom - a.zoom) * 0.02;

      if (!puck.current) {
        const d = document.createElement('div');
        d.className = 'sr-puck';
        d.innerHTML = '<svg viewBox="0 0 48 48" width="48" height="48"><circle cx="24" cy="24" r="21" fill="#fff"/><circle cx="24" cy="24" r="21" fill="none" stroke="rgba(0,0,0,0.12)" stroke-width="1"/><path d="M24 9 L35 35 L24 29 L13 35 Z" fill="#2f7cf6" stroke="#2f7cf6" stroke-width="2" stroke-linejoin="round"/></svg>';
        puck.current = new maplibregl.Marker({ element: d, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat([s.lng, s.lat]).addTo(m);
      }
      puck.current.setLngLat([s.lng, s.lat]).setRotation(s.bearing);

      const total = totalRef.current;
      if (total > 0 && s.along !== undefined) {
        const frac = Math.min(0.999999, Math.max(0.000001, s.along / total));
        if (Math.abs(frac - lastFrac.current) > 0.00005) {
          lastFrac.current = frac;
          m.setPaintProperty('leg-line', 'line-gradient', ['step', ['line-progress'], GRAY, frac, BLUE]);
          m.setPaintProperty('leg-casing', 'line-gradient', ['step', ['line-progress'], GRAY_DARK, frac, BLUE_DARK]);
        }
      }

      if (followRef.current && now > a.resumeAt) {
        programmatic.current = true;
        const ins = insetsRef.current;
        m.jumpTo({ center: [s.lng, s.lat], bearing: s.bearing, pitch: PITCH, zoom: a.zoom, padding: { top: ins.top + 120, bottom: ins.bottom, left: 0, right: 0 } });
        programmatic.current = false;
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [loaded]);

  // Overzicht van de hele rit.
  useEffect(() => {
    const m = map.current;
    if (!m || !overview || !leg?.length) return;
    const b = new maplibregl.LngLatBounds();
    leg.forEach((c) => b.extend(toLngLat(c)));
    const s = anim.current.shown;
    if (s) b.extend([s.lng, s.lat]);
    programmatic.current = true;
    m.fitBounds(b, { padding: { top: insets.top + 30, bottom: insets.bottom + 30, left: 40, right: 40 }, pitch: 0, bearing: 0, duration: 700 });
    m.once('moveend', () => (programmatic.current = false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview, loaded]);

  // maplibregl-map zet position:relative op de container; daarom een buitenste laag die het scherm vult.
  return (
    <div className="absolute inset-0">
      <div ref={el} className="h-full w-full" />
    </div>
  );
}
