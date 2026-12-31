import type { Route, Stop } from '../types';
import { FINAL_STATUSES } from '../types';
import { haversineM } from '../util';

/**
 * Geleerde tijd aan de deur (s): uit de tijd tussen opeenvolgende afgeronde stops, min een schatting
 * van de rijtijd daartussen. Met weinig metingen schuift het geleidelijk van de standaard naar wat jij echt doet.
 */
export function learnedServiceSec(route: Route, defaultSec: number): { sec: number; samples: number } {
  const done = route.stops
    .filter((s) => s.completedAt && s.lat !== undefined && FINAL_STATUSES.includes(s.status))
    .sort((a, b) => Date.parse(a.completedAt!) - Date.parse(b.completedAt!));
  const samples: number[] = [];
  for (let i = 1; i < done.length; i++) {
    const a = done[i - 1], b = done[i];
    const gap = (Date.parse(b.completedAt!) - Date.parse(a.completedAt!)) / 1000;
    if (gap <= 0 || gap > 45 * 60) continue; // pauze of dag-overgang: niet meetellen
    // Rijtijd in de stad: hemelsbreed × 1,4 bij ±25 km/u, plus 20 s parkeren/optrekken.
    const driveSec = (haversineM({ lat: a.lat!, lng: a.lng! }, { lat: b.lat!, lng: b.lng! }) * 1.4) / (25 / 3.6) + 20;
    samples.push(Math.min(900, Math.max(15, gap - driveSec)));
  }
  if (!samples.length) return { sec: defaultSec, samples: 0 };
  samples.sort((x, y) => x - y);
  const median = samples[Math.floor(samples.length / 2)];
  const w = samples.length / (samples.length + 3);
  return { sec: Math.round(w * median + (1 - w) * defaultSec), samples: samples.length };
}

export interface LiveSchedule {
  /** Verwachte aankomst per open stop. */
  etas: Map<string, Date>;
  /** Verwacht klaar (incl. rit naar de eindstop, indien ingesteld). */
  finish?: Date;
  serviceSec: number;
}

/**
 * Tijden live doorrekenen vanaf nu: de volgende stop op de echte (live verkeer) aankomsttijd, daarna
 * de geplande rijtijden tussen de stops plus de geleerde tijd per stop.
 */
export function liveSchedule(route: Route, opts: { now?: Date; nextStopId?: string; nextArrival?: Date; defaultServiceSec?: number } = {}): LiveSchedule {
  const now = opts.now ?? new Date();
  const ordered = [...route.stops].sort((a, b) => a.sequence - b.sequence);
  const open = ordered.filter((s) => !FINAL_STATUSES.includes(s.status) && s.geocodeStatus !== 'failed');
  const fallback = open[0]?.serviceTimeSec ?? opts.defaultServiceSec ?? 120;
  const { sec: serviceSec } = learnedServiceSec(route, opts.defaultServiceSec ?? fallback);
  const etas = new Map<string, Date>();
  if (!open.length) return { etas, serviceSec };

  // Geplande rijtijd naar stop i = geplande aankomst i − (geplande aankomst vorige + zijn tijd aan de deur).
  const plannedDrive = (prev: Stop, cur: Stop) =>
    prev.eta && cur.eta ? Math.max(0, (Date.parse(cur.eta) - Date.parse(prev.eta)) / 1000 - prev.serviceTimeSec) : 180;

  const first = open.find((s) => s.id === opts.nextStopId) ?? open[0];
  const startIdx = open.indexOf(first);
  let arrival = opts.nextArrival ?? (first.eta && Date.parse(first.eta) > now.getTime() ? new Date(first.eta) : now);
  etas.set(first.id, arrival);
  let prev = first;
  for (const s of [...open.slice(startIdx + 1), ...open.slice(0, startIdx)]) {
    const depart = arrival.getTime() + serviceSec * 1000;
    arrival = new Date(depart + plannedDrive(prev, s) * 1000);
    etas.set(s.id, arrival);
    prev = s;
  }
  let finish = new Date(arrival.getTime() + serviceSec * 1000);
  // Rit naar de eindstop: zoals gepland (einde planning − vertrek laatste stop).
  if (route.end && route.metrics?.endTime && prev.eta) {
    const toEnd = (Date.parse(route.metrics.endTime) - Date.parse(prev.eta)) / 1000 - prev.serviceTimeSec;
    if (toEnd > 0 && toEnd < 4 * 3600) finish = new Date(finish.getTime() + toEnd * 1000);
  }
  return { etas, finish, serviceSec };
}
