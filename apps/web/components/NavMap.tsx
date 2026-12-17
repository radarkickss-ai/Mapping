'use client';
import { STATUS_COLORS, type Route } from '@swiftroute/core';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';

export interface NavMapProps {
  route?: Route;
  /** Volledige rit naar de huidige bestemming [lat, lng]. */
  leg?: [number, number][];
  /** Hoeveel van de rit al gereden is (index in leg + exact punt), voor het grijze deel. */
  traveled?: { segment: number; point: { lat: number; lng: number } } | null;
  /** Positie (bij voorkeur op de route vastgeklikt) en rijrichting. */
  position?: { lat: number; lng: number; bearing: number } | null;
  /** Camera volgt de bestuurder (rijrichting boven, gekanteld). Uit = overzicht. */
  follow: boolean;
  /** Toon de hele rit in één beeld (knop "overzicht"). */
  overview?: boolean;
  onUserMove?: () => void;
  night?: boolean;
  /** Ruimte die de balken boven/onder innemen (px). */
  insets?: { top: number; bottom: number };
}

const STYLE_DAY = process.env.NEXT_PUBLIC_NAV_STYLE_DAY || 'https://tiles.openfreemap.org/styles/liberty';
const STYLE_NIGHT = process.env.NEXT_PUBLIC_NAV_STYLE_NIGHT || 'https://tiles.openfreemap.org/styles/dark';

// Zie scripts/copy-maplibre-worker.mjs.
if (typeof window !== 'undefined') maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');

const toLngLat = (c: [number, number]): [number, number] => [c[1], c[0]];

/**
 * Navigatiekaart zoals Google Maps / Apple Kaarten: vectorkaart die meedraait met de rijrichting,
 * gekanteld (3D-perspectief), met de bestuurder onderin beeld en een dikke routelijn.
 */
export default function NavMap({ route, leg, traveled, position, follow, overview, onUserMove, night, insets = { top: 140, bottom: 160 } }: NavMapProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const puck = useRef<maplibregl.Marker | null>(null);
  const stopMarkers = useRef<maplibregl.Marker[]>([]);
  const [loaded, setLoaded] = useState(false);
  const programmatic = useRef(false);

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
      // Rustige kaart tijdens het rijden (zoals Google Maps): geen winkels, horeca en andere POI's.
      for (const l of m.getStyle().layers ?? []) {
        if (/poi|aerodrome|airport/i.test(l.id) && l.type === 'symbol') m.setLayoutProperty(l.id, 'visibility', 'none');
      }
      m.addSource('leg', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addSource('done', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      // Routelijn met donkere rand, zoals Google Maps.
      m.addLayer({ id: 'leg-casing', type: 'line', source: 'leg', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0b3d91', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 7, 18, 22] } });
      m.addLayer({ id: 'leg-line', type: 'line', source: 'leg', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#2f7cf6', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 5, 18, 16] } });
      m.addLayer({ id: 'done-line', type: 'line', source: 'done', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#9aa4b2', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 5, 18, 16] } });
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
      setLoaded(false);
    };
    // Stijl wisselt bij dag/nacht: kaart opnieuw opbouwen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [night]);

  // Routelijn: gereden deel grijs, rest blauw.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const line = leg ?? [];
    const cut = traveled ? traveled.segment + 1 : 0;
    const p = traveled?.point;
    const doneCoords = p ? [...line.slice(0, cut).map(toLngLat), [p.lng, p.lat]] : [];
    const restCoords = p ? [[p.lng, p.lat], ...line.slice(cut).map(toLngLat)] : line.map(toLngLat);
    (m.getSource('leg') as maplibregl.GeoJSONSource).setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: restCoords } });
    (m.getSource('done') as maplibregl.GeoJSONSource).setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: doneCoords } });
  }, [leg, traveled, loaded]);

  // Genummerde stops.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    stopMarkers.current.forEach((mk) => mk.remove());
    stopMarkers.current = [];
    const open = (route?.stops ?? []).filter((s) => s.lat !== undefined && ['pending', 'en_route', 'retry'].includes(s.status));
    for (const s of open) {
      const d = document.createElement('div');
      const current = s.status === 'en_route';
      d.className = 'sr-marker';
      d.style.cssText = `width:${current ? 34 : 26}px;height:${current ? 34 : 26}px;background:${STATUS_COLORS[s.status]};`;
      d.textContent = String(s.sequence);
      stopMarkers.current.push(new maplibregl.Marker({ element: d }).setLngLat([s.lng!, s.lat!]).addTo(m));
    }
  }, [route, loaded]);

  // Positie-pijl (navigatiepuck) en camera.
  useEffect(() => {
    const m = map.current;
    if (!m || !position) return;
    if (!puck.current) {
      const d = document.createElement('div');
      d.className = 'sr-puck';
      d.innerHTML = '<svg viewBox="0 0 48 48" width="48" height="48"><circle cx="24" cy="24" r="21" fill="#fff"/><circle cx="24" cy="24" r="21" fill="none" stroke="rgba(0,0,0,0.12)" stroke-width="1"/><path d="M24 9 L35 35 L24 29 L13 35 Z" fill="#2f7cf6" stroke="#2f7cf6" stroke-width="2" stroke-linejoin="round"/></svg>';
      puck.current = new maplibregl.Marker({ element: d, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat([position.lng, position.lat]).addTo(m);
    }
    puck.current.setLngLat([position.lng, position.lat]).setRotation(position.bearing);
    if (follow) {
      programmatic.current = true;
      m.easeTo({
        center: [position.lng, position.lat],
        bearing: position.bearing,
        pitch: 58,
        zoom: 17.2,
        // Bestuurder in het onderste deel van het scherm, zodat je ver vooruit kijkt.
        padding: { top: insets.top + 120, bottom: insets.bottom, left: 0, right: 0 },
        duration: 900,
        easing: (t: number) => t,
      });
      m.once('moveend', () => (programmatic.current = false));
    }
  }, [position, follow, insets.top, insets.bottom]);

  // Overzicht van de hele rit.
  useEffect(() => {
    const m = map.current;
    if (!m || !overview || !leg?.length) return;
    const b = new maplibregl.LngLatBounds();
    leg.forEach((c) => b.extend(toLngLat(c)));
    if (position) b.extend([position.lng, position.lat]);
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
