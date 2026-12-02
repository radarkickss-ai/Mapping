import type { LatLng, NavigationApp } from '../types';
import { distanceToPolylineM, haversineM } from '../util';

export type Platform = 'ios' | 'android' | 'web';

/**
 * Deep links naar externe navigatie-apps. De interne planner bepaalt de volgorde;
 * de externe app verzorgt alleen de rit naar de volgende bestemming.
 */
export function navigationUrl(app: Exclude<NavigationApp, 'internal'>, dest: LatLng & { label?: string }, platform: Platform = 'web'): string {
  const ll = `${dest.lat},${dest.lng}`;
  switch (app) {
    case 'google':
      if (platform === 'ios') return `comgooglemaps://?daddr=${ll}&directionsmode=driving`;
      return `https://www.google.com/maps/dir/?api=1&destination=${ll}&travelmode=driving`;
    case 'apple':
      return platform === 'ios' ? `maps://?daddr=${ll}&dirflg=d` : `https://maps.apple.com/?daddr=${ll}&dirflg=d`;
    case 'waze':
      return `https://waze.com/ul?ll=${ll}&navigate=yes`;
  }
}

/** Web-fallback als de native app niet geïnstalleerd is. */
export function navigationFallbackUrl(app: Exclude<NavigationApp, 'internal'>, dest: LatLng): string {
  return navigationUrl(app, dest, 'web');
}

export interface DeviationState {
  offRouteSince?: number;
  lastRerouteAt?: number;
}

/**
 * Afwijkingsdetectie: de bezorger is "van de route" als de GPS-positie langer dan `graceMs`
 * meer dan `thresholdM` van de routelijn ligt (rekening houdend met GPS-nauwkeurigheid).
 */
export function detectDeviation(
  pos: LatLng & { accuracy?: number },
  line: [number, number][],
  state: DeviationState,
  now = Date.now(),
  opts: { thresholdM?: number; graceMs?: number; cooldownMs?: number } = {},
): { offRoute: boolean; shouldReroute: boolean; distanceM: number; state: DeviationState } {
  const threshold = (opts.thresholdM ?? 60) + Math.min(100, pos.accuracy ?? 0);
  const grace = opts.graceMs ?? 15000;
  const cooldown = opts.cooldownMs ?? 60000;
  const d = distanceToPolylineM(pos, line);
  if (d <= threshold) return { offRoute: false, shouldReroute: false, distanceM: d, state: { ...state, offRouteSince: undefined } };
  const since = state.offRouteSince ?? now;
  const shouldReroute = now - since >= grace && (!state.lastRerouteAt || now - state.lastRerouteAt >= cooldown);
  return { offRoute: true, shouldReroute, distanceM: d, state: { offRouteSince: since, lastRerouteAt: shouldReroute ? now : state.lastRerouteAt } };
}

/** Is de bezorger bij de bestemming aangekomen? */
export function hasArrived(pos: LatLng, dest: LatLng, radiusM = 40): boolean {
  return haversineM(pos, dest) <= radiusM;
}

/** Resterende afstand langs de polyline vanaf het dichtstbijzijnde punt. */
export function remainingAlongLine(pos: LatLng, line: [number, number][]): number {
  if (line.length < 2) return line.length ? haversineM(pos, { lat: line[0][0], lng: line[0][1] }) : 0;
  let bestIdx = 0, best = Infinity;
  for (let i = 0; i < line.length; i++) {
    const d = haversineM(pos, { lat: line[i][0], lng: line[i][1] });
    if (d < best) { best = d; bestIdx = i; }
  }
  let rest = best;
  for (let i = bestIdx; i < line.length - 1; i++) rest += haversineM({ lat: line[i][0], lng: line[i][1] }, { lat: line[i + 1][0], lng: line[i + 1][1] });
  return rest;
}
