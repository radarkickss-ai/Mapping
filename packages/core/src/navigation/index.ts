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

// ---------------------------------------------------------------------------
// Turn-by-turn: voortgang langs de route (zoals Google/Apple Maps)
// ---------------------------------------------------------------------------

export interface RouteIndex {
  line: [number, number][];
  /** Cumulatieve afstand (m) tot elk punt van de lijn. */
  cum: number[];
  total: number;
}

export function buildRouteIndex(line: [number, number][]): RouteIndex {
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + haversineM({ lat: line[i - 1][0], lng: line[i - 1][1] }, { lat: line[i][0], lng: line[i][1] }));
  return { line, cum, total: cum[cum.length - 1] ?? 0 };
}

/** Kompasrichting (0 = noord, 90 = oost) van a naar b. */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) - Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export interface Projection {
  /** Afgelegde afstand langs de route tot het geprojecteerde punt. */
  alongM: number;
  /** Afstand van de positie tot de route. */
  offRouteM: number;
  /** Punt op de route (voor "vastklikken" van de positie, zoals navigatie-apps doen). */
  point: LatLng;
  /** Rijrichting van de route op dat punt. */
  bearing: number;
  segment: number;
}

/**
 * Projecteer een positie op de route. `fromSegment` beperkt het zoeken tot vanaf het vorige segment
 * (met wat speling), zodat een route die over zichzelf terugloopt niet verspringt.
 */
export function projectOnRoute(pos: LatLng, idx: RouteIndex, fromSegment = 0): Projection {
  const { line, cum } = idx;
  if (line.length < 2) {
    const p = line[0] ? { lat: line[0][0], lng: line[0][1] } : pos;
    return { alongM: 0, offRouteM: haversineM(pos, p), point: p, bearing: 0, segment: 0 };
  }
  const k = Math.cos((pos.lat * Math.PI) / 180);
  let best = { d: Infinity, seg: 0, t: 0 };
  const start = Math.max(0, fromSegment - 3);
  for (let i = start; i < line.length - 1; i++) {
    const ax = line[i][1] * k, ay = line[i][0], bx = line[i + 1][1] * k, by = line[i + 1][0];
    const px = pos.lng * k, py = pos.lat;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    const q = { lat: ay + t * dy, lng: (ax + t * dx) / k };
    const d = haversineM(pos, q);
    if (d < best.d - 0.01) best = { d, seg: i, t };
  }
  const a = { lat: line[best.seg][0], lng: line[best.seg][1] }, b = { lat: line[best.seg + 1][0], lng: line[best.seg + 1][1] };
  const point = { lat: a.lat + best.t * (b.lat - a.lat), lng: a.lng + best.t * (b.lng - a.lng) };
  const segLen = cum[best.seg + 1] - cum[best.seg];
  return { alongM: cum[best.seg] + best.t * segLen, offRouteM: best.d, point, bearing: bearingDeg(a, b), segment: best.seg };
}

/** Positie van elke manoeuvre langs de route (in volgorde, zonder terug te springen). */
export function stepPositions(steps: { location: [number, number] }[], idx: RouteIndex): number[] {
  let seg = 0;
  return steps.map((s) => {
    const p = projectOnRoute({ lat: s.location[0], lng: s.location[1] }, idx, seg);
    seg = p.segment;
    return p.alongM;
  });
}

export interface NavProgress extends Projection {
  /** Index van de eerstvolgende manoeuvre (-1 = geen meer). */
  nextStep: number;
  /** Afstand tot die manoeuvre. */
  distToNextM: number;
  remainingM: number;
}

export function navProgress(pos: LatLng, idx: RouteIndex, stepAlong: number[], fromSegment = 0): NavProgress {
  const p = projectOnRoute(pos, idx, fromSegment);
  // De vertrek-manoeuvre (index 0) overslaan; een manoeuvre waar je net langs bent telt niet meer.
  let next = -1;
  for (let i = 1; i < stepAlong.length; i++) {
    if (stepAlong[i] > p.alongM + 3) {
      next = i;
      break;
    }
  }
  return { ...p, nextStep: next, distToNextM: next >= 0 ? stepAlong[next] - p.alongM : 0, remainingM: Math.max(0, idx.total - p.alongM) };
}

/** Afstand netjes afgerond zoals navigatie-apps: 1,2 km · 800 m · 350 m · 50 m. */
export function formatNavDistance(m: number): string {
  if (m >= 1000) return `${(Math.round(m / 100) / 10).toString().replace('.', ',')} km`;
  if (m >= 300) return `${Math.round(m / 50) * 50} m`;
  if (m >= 100) return `${Math.round(m / 10) * 10} m`;
  return `${Math.max(0, Math.round(m / 5) * 5)} m`;
}

/** Korte gesproken/visuele instructie zonder afstand, bijv. "Sla linksaf naar Rokin". */
export function maneuverText(step: { maneuver?: string; street?: string; exit?: number; instruction: string }): string {
  const to = step.street ? ` naar ${step.street}` : '';
  switch (step.maneuver) {
    case 'left': return `Sla linksaf${to}`;
    case 'right': return `Sla rechtsaf${to}`;
    case 'slight-left': return `Houd links aan${to}`;
    case 'slight-right': return `Houd rechts aan${to}`;
    case 'sharp-left': return `Sla scherp linksaf${to}`;
    case 'sharp-right': return `Sla scherp rechtsaf${to}`;
    case 'uturn': return 'Keer om';
    case 'roundabout': return `Neem op de rotonde de ${step.exit ? `${step.exit}e ` : ''}afslag${to}`;
    case 'fork-left': return `Houd links aan${to}`;
    case 'fork-right': return `Houd rechts aan${to}`;
    case 'ramp-left':
    case 'ramp-right': return `Neem de afrit${to}`;
    case 'merge': return `Voeg in${to}`;
    case 'arrive': return 'Je bent op je bestemming';
    case 'straight': return `Ga rechtdoor${to}`;
    default: return step.instruction;
  }
}

/** Welke gesproken aankondiging hoort bij deze afstand (zoals Google: ver, dichtbij, nu)? */
export function announcementStage(distM: number, speedMs = 10): 'far' | 'near' | 'now' | null {
  const far = Math.min(800, Math.max(400, speedMs * 25)); // ~25 s vooruit, 400–800 m
  if (distM <= 30) return 'now';
  if (distM <= 130) return 'near';
  if (distM <= far && distM > 160) return 'far';
  return null;
}

/** Punt op de route op `along` meter vanaf het begin. */
export function pointAlong(idx: RouteIndex, along: number): [number, number] {
  const { line, cum } = idx;
  if (along <= 0) return line[0];
  if (along >= idx.total) return line[line.length - 1];
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= along) lo = mid;
    else hi = mid;
  }
  const t = cum[hi] > cum[lo] ? (along - cum[lo]) / (cum[hi] - cum[lo]) : 0;
  const a = line[lo], b = line[hi];
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}

/** Stuk route tussen twee afstanden (voor de witte afslagpijl op de kaart, zoals Apple Kaarten). */
export function sliceRoute(idx: RouteIndex, from: number, to: number): [number, number][] {
  const a = Math.max(0, from), b = Math.min(idx.total, to);
  if (b <= a) return [];
  const out: [number, number][] = [pointAlong(idx, a)];
  for (let i = 0; i < idx.cum.length; i++) if (idx.cum[i] > a && idx.cum[i] < b) out.push(idx.line[i]);
  out.push(pointAlong(idx, b));
  return out;
}

/**
 * Alleen echte manoeuvres tonen, zoals Apple Kaarten: "rechtdoor" waar de weg alleen van naam verandert
 * wordt samengevoegd met de stap ervoor (afstand/tijd tellen op). Vertrek en aankomst blijven altijd.
 */
export function significantSteps<T extends { maneuver?: string; distanceM: number; durationSec: number }>(steps: T[]): T[] {
  const out: T[] = [];
  steps.forEach((s, i) => {
    const keep = i === 0 || i === steps.length - 1 || s.maneuver !== 'straight' || !out.length;
    if (keep) out.push({ ...s });
    else {
      const prev = out[out.length - 1];
      prev.distanceM += s.distanceM;
      prev.durationSec += s.durationSec;
    }
  });
  return out;
}

export interface DestinationSide {
  side: 'left' | 'right' | 'ahead';
  /** Afstand (m) van het eindpunt op de weg tot het adres (de "loopafstand" naar de deur). */
  offsetM: number;
}

/**
 * Aan welke kant van de weg ligt het adres? Kijkt naar de rijrichting op de laatste ±20 m van de route
 * en de positie van het adres t.o.v. het eindpunt op de weg (zoals "bestemming aan je rechterkant").
 */
export function destinationSide(line: [number, number][], target: LatLng): DestinationSide | undefined {
  if (line.length < 2) return undefined;
  const end = line[line.length - 1];
  // Punt ±20 m vóór het eind langs de route.
  let i = line.length - 2;
  let back = 0;
  while (i > 0 && back < 20) {
    back += haversineM({ lat: line[i][0], lng: line[i][1] }, { lat: line[i + 1][0], lng: line[i + 1][1] });
    if (back >= 20) break;
    i--;
  }
  const from = line[i];
  const k = Math.cos((end[0] * Math.PI) / 180);
  const m = 111_320;
  const dx = (end[1] - from[1]) * k * m, dy = (end[0] - from[0]) * m;
  const tx = (target.lng - end[1]) * k * m, ty = (target.lat - end[0]) * m;
  const len = Math.hypot(dx, dy);
  const offsetM = Math.hypot(tx, ty);
  if (len < 1) return { side: 'ahead', offsetM };
  // Kruisproduct: positief = links van de rijrichting.
  const lateral = (dx * ty - dy * tx) / len;
  if (Math.abs(lateral) < 4) return { side: 'ahead', offsetM };
  return { side: lateral > 0 ? 'left' : 'right', offsetM };
}
export * from './cameras';
