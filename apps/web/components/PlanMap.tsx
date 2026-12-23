'use client';
import { FINAL_STATUSES, type Route, type Stop } from '@swiftroute/core';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import { brightenDarkRoads } from '@/lib/mapstyle';
import { addTrafficLayer } from '@/lib/traffic';

export interface PlanMapProps {
  route?: Route;
  me?: { lat: number; lng: number } | null;
  selectedStopId?: string;
  onSelectStop?: (stop: Stop) => void;
  /** Ruimte (px) die zoekbalk en onderpaneel innemen. */
  padding?: { top: number; bottom: number; left?: number };
  /** Centreer op dit punt (bijv. een gekozen stop). */
  focus?: { lat: number; lng: number; key: string } | null;
  /** Donkere kaart (nachtstand). */
  night?: boolean;
}

/** Rustige, lichte kaart (zoals Apple Kaarten). Aan te passen met NEXT_PUBLIC_PLAN_STYLE. */
const STYLE = process.env.NEXT_PUBLIC_PLAN_STYLE || 'https://tiles.openfreemap.org/styles/positron';
const STYLE_NIGHT = process.env.NEXT_PUBLIC_PLAN_STYLE_NIGHT || 'https://tiles.openfreemap.org/styles/dark';
if (typeof window !== 'undefined') maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');

const empty = { type: 'FeatureCollection' as const, features: [] };

/** Kleur per stop: blauw = te doen, groen = afgeleverd, rood = probleem, grijs = overgeslagen. */
function stopColor(s: Stop) {
  if (s.geocodeStatus === 'failed' || s.status === 'not_home' || s.status === 'refused' || s.status === 'wrong_address') return '#ef4444';
  if (s.status === 'delivered') return '#22c55e';
  if (FINAL_STATUSES.includes(s.status)) return '#9ca3af';
  return '#2563eb';
}

/** Hoofdscherm-kaart: licht en rustig, genummerde stops en de geplande route als één blauwe lijn. */
export default function PlanMap({ route, me, selectedStopId, onSelectStop, padding = { top: 90, bottom: 200 }, focus, night }: PlanMapProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const meMarker = useRef<maplibregl.Marker | null>(null);
  const fitted = useRef<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const pad = { top: padding.top + 20, bottom: padding.bottom + 20, left: (padding.left ?? 0) + 30, right: 30 };

  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({ container: el.current, style: night ? STYLE_NIGHT : STYLE, center: [4.9, 52.37], zoom: 11, attributionControl: { compact: true } });
    map.current = m;
    m.on('load', () => {
      // Rustig: geen winkels, horeca en andere POI's.
      for (const l of m.getStyle().layers ?? []) if (/poi/i.test(l.id) && l.type === 'symbol') m.setLayoutProperty(l.id, 'visibility', 'none');
      if (night) brightenDarkRoads(m);
      m.addSource('route', { type: 'geojson', data: empty });
      m.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1e40af', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 10] } });
      m.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#3b82f6', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 16, 7] } });
      void addTrafficLayer(m, 'route-casing', night);
      setLoaded(true);
    });
    return () => {
      markers.current.forEach((mk) => mk.remove());
      markers.current = [];
      meMarker.current = null;
      fitted.current = null;
      m.remove();
      map.current = null;
      setLoaded(false);
    };
    // Dag/nacht wisselt de kaartstijl: kaart opnieuw opbouwen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [night]);

  // Route en stops.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const geo = route?.geometry ?? [];
    (m.getSource('route') as maplibregl.GeoJSONSource).setData(
      geo.length > 1 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: geo.map(([la, ln]) => [ln, la]) } } : empty,
    );
    markers.current.forEach((mk) => mk.remove());
    markers.current = [];
    const stops = (route?.stops ?? []).filter((s) => s.lat !== undefined);
    for (const s of stops) {
      const d = document.createElement('button');
      const sel = s.id === selectedStopId;
      const size = sel ? 34 : 26;
      d.type = 'button';
      d.setAttribute('aria-label', `Stop ${s.sequence}`);
      d.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:${stopColor(s)};color:#fff;font:700 ${sel ? 14 : 12}px system-ui;display:flex;align-items:center;justify-content:center;border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.3);cursor:pointer`;
      d.textContent = String(s.sequence);
      d.onclick = (e) => {
        e.stopPropagation();
        onSelectStop?.(s);
      };
      markers.current.push(new maplibregl.Marker({ element: d }).setLngLat([s.lng!, s.lat!]).addTo(m));
    }
    // Eén keer per route (of bij meer stops) alles in beeld brengen.
    const key = `${route?.id}:${stops.length}:${geo.length}`;
    if (stops.length && fitted.current !== key) {
      fitted.current = key;
      const b = new maplibregl.LngLatBounds();
      stops.forEach((s) => b.extend([s.lng!, s.lat!]));
      if (route?.start) b.extend([route.start.lng, route.start.lat]);
      m.fitBounds(b, { padding: pad, maxZoom: 15, duration: 600 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, selectedStopId, loaded]);

  // Eigen positie: blauwe stip.
  useEffect(() => {
    const m = map.current;
    if (!m || !me) return;
    if (!meMarker.current) {
      const d = document.createElement('div');
      d.style.cssText = 'width:18px;height:18px;border-radius:50%;background:#2563eb;border:3px solid #fff;box-shadow:0 0 0 6px rgba(37,99,235,.2),0 1px 4px rgba(0,0,0,.3)';
      meMarker.current = new maplibregl.Marker({ element: d }).setLngLat([me.lng, me.lat]).addTo(m);
      if (!route?.stops.length) m.jumpTo({ center: [me.lng, me.lat], zoom: 14 });
    } else meMarker.current.setLngLat([me.lng, me.lat]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  useEffect(() => {
    if (focus) map.current?.easeTo({ center: [focus.lng, focus.lat], zoom: Math.max(map.current.getZoom(), 15), padding: pad, duration: 500 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  return (
    <div className="absolute inset-0">
      <div ref={el} className="h-full w-full" />
    </div>
  );
}
