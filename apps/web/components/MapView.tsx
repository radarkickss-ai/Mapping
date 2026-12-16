'use client';
import { STATUS_COLORS, type Route, type Stop } from '@swiftroute/core';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { publicConfig } from '@/lib/config';

export interface MapViewProps {
  route?: Route;
  me?: { lat: number; lng: number } | null;
  /** Extra lijn (bijv. de huidige rit in navigatie). */
  leg?: [number, number][];
  selectedStopId?: string;
  onSelectStop?: (stop: Stop) => void;
  follow?: boolean;
  className?: string;
  /** Ruimte (px) die panelen boven/onder/links innemen, zodat stops niet onder een paneel vallen. */
  padding?: { top?: number; bottom?: number; left?: number };
  /** Centreer op dit punt (bijv. een gekozen stop). */
  focus?: { lat: number; lng: number; key: string } | null;
}

function markerIcon(stop: Stop, current: boolean, selected: boolean) {
  const color = STATUS_COLORS[stop.status];
  const size = current || selected ? 32 : 24;
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div class="sr-marker ${current ? 'current' : ''}" style="width:${size}px;height:${size}px;background:${color};${selected ? 'outline:3px solid #fff;' : ''}">${stop.sequence}</div>`,
  });
}

/**
 * Interactieve kaart (Leaflet). Groen = afgeleverd, oranje = huidige bestemming, blauw = te bezorgen, rood = probleem.
 * Toont de geoptimaliseerde route, het resterende deel en de GPS-positie.
 */
export default function MapView({ route, me, leg, selectedStopId, onSelectStop, follow, className, padding, focus }: MapViewProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<L.LayerGroup | null>(null);
  const meMarker = useRef<L.Marker | null>(null);
  const fitted = useRef<string | null>(null);

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { zoomControl: false, attributionControl: true }).setView([52.37, 4.9], 11);
    // Op touchscreens zoom je met twee vingers; zoomknoppen alleen met muis.
    if (window.matchMedia('(pointer: fine)').matches) L.control.zoom({ position: 'bottomright' }).addTo(map.current);
    L.tileLayer(publicConfig.tileUrl, { attribution: publicConfig.tileAttribution, maxZoom: 19, subdomains: 'abcd', className: publicConfig.tileDark ? 'sr-dark-tiles' : '' }).addTo(map.current);
    layers.current = L.layerGroup().addTo(map.current);
    return () => {
      map.current?.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current, g = layers.current;
    if (!m || !g) return;
    g.clearLayers();
    if (!route) return;
    const stops = [...route.stops].filter((s) => s.lat !== undefined && s.lng !== undefined).sort((a, b) => a.sequence - b.sequence);
    const current = stops.find((s) => s.status === 'en_route') ?? stops.find((s) => ['pending', 'retry'].includes(s.status));

    if (route.geometry?.length) {
      L.polyline(route.geometry, { color: '#3B82F6', weight: 4, opacity: 0.35 }).addTo(g);
    }
    // Resterende route: van huidige bestemming door de open stops (rechte verbindingslijnen alleen als visuele volgorde-aanduiding
    // wanneer er geen routegeometrie is; afstanden komen altijd uit de routeprovider).
    const open = stops.filter((s) => ['pending', 'en_route', 'retry'].includes(s.status));
    if (!route.geometry?.length && open.length > 1) {
      L.polyline(open.map((s) => [s.lat!, s.lng!] as [number, number]), { color: '#1ff28a', weight: 2, opacity: 0.5, dashArray: '4 6' }).addTo(g);
    }
    if (leg?.length) L.polyline(leg, { color: '#1ff28a', weight: 6, opacity: 0.9 }).addTo(g);

    for (const s of stops) {
      const mk = L.marker([s.lat!, s.lng!], { icon: markerIcon(s, s.id === current?.id, s.id === selectedStopId), zIndexOffset: s.id === current?.id ? 1000 : 0 });
      mk.on('click', () => onSelectStop?.(s));
      mk.addTo(g);
    }
    if (route.start) {
      L.circleMarker([route.start.lat, route.start.lng], { radius: 8, color: '#fff', fillColor: '#0f1d36', fillOpacity: 1, weight: 3 }).bindTooltip(`Start: ${route.start.label}`).addTo(g);
    }
    // Eén keer per route inzoomen op alle stops
    const key = `${route.id}:${stops.length}`;
    if (fitted.current !== key && stops.length) {
      fitted.current = key;
      const pts = stops.map((s) => [s.lat!, s.lng!] as [number, number]);
      if (route.start) pts.push([route.start.lat, route.start.lng]);
      m.fitBounds(L.latLngBounds(pts), {
        paddingTopLeft: [(padding?.left ?? 0) + 40, (padding?.top ?? 0) + 40],
        paddingBottomRight: [40, (padding?.bottom ?? 0) + 40],
        maxZoom: 16,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, leg, selectedStopId, onSelectStop]);

  useEffect(() => {
    if (focus && map.current) map.current.setView([focus.lat, focus.lng], Math.max(map.current.getZoom(), 16), { animate: true });
  }, [focus?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Zonder stops: begin bij de eigen positie (zoals Google Maps).
  useEffect(() => {
    if (me && map.current && !route?.stops.some((s) => s.lat !== undefined) && !fitted.current) {
      map.current.setView([me.lat, me.lng], 14);
      fitted.current = 'me';
    }
  }, [me, route]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!me) {
      meMarker.current?.remove();
      meMarker.current = null;
      return;
    }
    if (!meMarker.current) meMarker.current = L.marker([me.lat, me.lng], { icon: L.divIcon({ className: '', html: '<div class="sr-me"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), zIndexOffset: 2000 }).addTo(m);
    else meMarker.current.setLatLng([me.lat, me.lng]);
    if (follow) m.setView([me.lat, me.lng], Math.max(m.getZoom(), 16), { animate: true });
  }, [me, follow]);

  return <div ref={el} className={className ?? 'h-[420px] w-full overflow-hidden rounded-2xl'} />;
}
