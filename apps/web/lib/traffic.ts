'use client';
import type * as maplibregl from 'maplibre-gl';
import { api } from './api';

let enabled: Promise<boolean> | null = null;
/** Is live verkeer (TomTom) op de server ingesteld? Eén keer per sessie opvragen. */
export function trafficEnabled(): Promise<boolean> {
  enabled ??= api.config().then((c) => !!c.navTraffic).catch(() => false);
  return enabled;
}

/** Filekleuren onder de routelijn leggen (alleen wegen met vertraging: oranje/rood). */
export async function addTrafficLayer(m: maplibregl.Map, beforeId: string, night = false) {
  if (!(await trafficEnabled()) || !m.getStyle() || m.getSource('traffic')) return;
  m.addSource('traffic', {
    type: 'raster',
    tiles: [`${location.origin}/api/traffic/{z}/{x}/{y}${night ? '?night=1' : ''}`],
    tileSize: 256,
    minzoom: 8,
    maxzoom: 18,
    attribution: '© TomTom verkeer',
  });
  m.addLayer({ id: 'traffic', type: 'raster', source: 'traffic', paint: { 'raster-opacity': 0.9 } }, m.getLayer(beforeId) ? beforeId : undefined);
}
