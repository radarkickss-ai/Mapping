import type { Route } from '../types';
import { FAILED_STATUSES, FINAL_STATUSES } from '../types';

export interface RouteProgress {
  total: number;
  delivered: number;
  open: number;
  failed: number;
  progressPct: number;
  drivenDistanceM: number;
  remainingDistanceM: number;
  totalDriveSec: number;
  avgSecPerDelivery: number | null;
  expectedEnd?: string;
  remainingSec: number;
}

/**
 * Realtime dashboardcijfers voor één route. Gebaseerd op de geplande legs (matrixwaarden):
 * gereden km = som van de geplande legs tot en met de laatst afgehandelde stop.
 */
export function routeProgress(route: Route, now = new Date()): RouteProgress {
  const stops = [...route.stops].sort((a, b) => a.sequence - b.sequence);
  const total = stops.length;
  const delivered = stops.filter((s) => s.status === 'delivered').length;
  const failed = stops.filter((s) => FAILED_STATUSES.includes(s.status)).length;
  const done = stops.filter((s) => FINAL_STATUSES.includes(s.status));
  const open = total - done.length;
  const totalDist = route.metrics?.totalDistanceM ?? 0;
  const ratio = total ? done.length / total : 0;
  // Leg-afstanden zijn niet per stop opgeslagen; verdeel proportioneel als benadering wanneer onbekend.
  const drivenDistanceM = Math.round(totalDist * ratio);
  const completedTimes = done.map((s) => s.completedAt).filter(Boolean).sort() as string[];
  let avg: number | null = null;
  if (completedTimes.length >= 2) {
    const span = (new Date(completedTimes[completedTimes.length - 1]).getTime() - new Date(completedTimes[0]).getTime()) / 1000;
    avg = span / (completedTimes.length - 1);
  }
  const lastOpen = stops.filter((s) => !FINAL_STATUSES.includes(s.status) && s.eta).pop();
  let expectedEnd = route.metrics?.endTime;
  let remainingSec = 0;
  if (lastOpen?.eta) {
    const endMs = new Date(lastOpen.eta).getTime() + lastOpen.serviceTimeSec * 1000;
    // Loopt de bezorger achter of voor? Gebruik het gemeten tempo als correctie wanneer beschikbaar.
    expectedEnd = new Date(Math.max(endMs, now.getTime())).toISOString();
    remainingSec = Math.max(0, (endMs - now.getTime()) / 1000);
    if (avg !== null && open > 0) {
      const paceEnd = now.getTime() + avg * open * 1000;
      if (paceEnd > endMs) {
        expectedEnd = new Date(paceEnd).toISOString();
        remainingSec = avg * open;
      }
    }
  } else if (open === 0) {
    remainingSec = 0;
    expectedEnd = completedTimes[completedTimes.length - 1] ?? expectedEnd;
  }
  return {
    total,
    delivered,
    open,
    failed,
    progressPct: total ? Math.round((done.length / total) * 100) : 0,
    drivenDistanceM,
    remainingDistanceM: Math.max(0, Math.round(totalDist - drivenDistanceM)),
    totalDriveSec: route.metrics?.totalDriveSec ?? 0,
    avgSecPerDelivery: avg,
    expectedEnd,
    remainingSec: Math.round(remainingSec),
  };
}

export interface PeriodStats {
  period: string; // YYYY-MM-DD, YYYY-Www of YYYY-MM
  routes: number;
  stops: number;
  delivered: number;
  failed: number;
  distanceM: number;
  driveSec: number;
  successRate: number;
}

function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** Dagelijkse, wekelijkse en maandelijkse statistieken over meerdere routes. */
export function aggregateStats(routes: Route[], granularity: 'day' | 'week' | 'month'): PeriodStats[] {
  const map = new Map<string, PeriodStats>();
  for (const r of routes) {
    const d = new Date(r.startTime);
    const key = granularity === 'day' ? d.toISOString().slice(0, 10) : granularity === 'week' ? isoWeek(d) : d.toISOString().slice(0, 7);
    const s = map.get(key) ?? { period: key, routes: 0, stops: 0, delivered: 0, failed: 0, distanceM: 0, driveSec: 0, successRate: 0 };
    s.routes++;
    s.stops += r.stops.length;
    s.delivered += r.stops.filter((x) => x.status === 'delivered').length;
    s.failed += r.stops.filter((x) => FAILED_STATUSES.includes(x.status)).length;
    s.distanceM += r.metrics?.totalDistanceM ?? 0;
    s.driveSec += r.metrics?.totalDriveSec ?? 0;
    map.set(key, s);
  }
  return [...map.values()]
    .map((s) => ({ ...s, successRate: s.delivered + s.failed ? Math.round((s.delivered / (s.delivered + s.failed)) * 1000) / 10 : 0 }))
    .sort((a, b) => a.period.localeCompare(b.period));
}
