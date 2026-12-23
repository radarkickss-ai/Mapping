import type { TravelMatrix } from '../routing';
import type { LatLng, Route, RouteComparison, RouteMetrics, RouteWarning, Stop } from '../types';
import { FINAL_STATUSES } from '../types';
import { formatDuration, nowIso, parseHHMM } from '../util';
import { simulate, solve, type Schedule, type SolverProblem } from './solver';

export type PlanNode = { kind: 'origin' } | { kind: 'stop'; stopId: string } | { kind: 'end' };

export interface PlanningPoints {
  points: LatLng[];
  nodes: PlanNode[];
  /** Stops die al afgehandeld zijn en hun volgorde behouden. */
  doneStopIds: string[];
  /** Stops in de vaste prefix (huidige bestemming + handmatig vastgezette stops). */
  lockedStopIds: string[];
  /** Stops zonder coördinaten — kunnen niet worden ingepland. */
  skippedStopIds: string[];
}

export interface PlanOptions {
  /** Herberekening van de resterende route (live), i.p.v. een volledige nieuwe optimalisatie. */
  reoptimize?: boolean;
  /** Huidige GPS-positie; wordt het vertrekpunt bij herberekening. */
  origin?: LatLng;
  /** Vertrektijd (standaard: route.startTime, of nu bij herberekening). */
  departure?: Date;
  timeZone?: string;
  timeLimitMs?: number;
  /**
   * Volgorde berekend door een externe solver (bijv. de OR-Tools-service), als knoopindices
   * van buildSolverProblem(). Wordt gevalideerd; bij een ongeldige volgorde valt de planner
   * terug op de ingebouwde solver.
   */
  presetOrder?: number[];
  /** Volgorde van de lijst aanhouden (geen optimalisatie). Standaard: route.keepOrder. */
  keepOrder?: boolean;
}

const isDone = (s: Stop) => FINAL_STATUSES.includes(s.status);
const hasCoords = (s: Stop) => typeof s.lat === 'number' && typeof s.lng === 'number' && s.geocodeStatus !== 'failed';

/**
 * Bepaal welke punten in de afstandsmatrix moeten. Volgorde: [vertrek, ...te plannen stops, eind?].
 * Route-locking: afgeronde stops vallen weg, de huidige bestemming en vastgezette stops vormen een vaste prefix.
 */
export function planningPoints(route: Route, opts: PlanOptions = {}): PlanningPoints {
  const bySeq = [...route.stops].sort((a, b) => a.sequence - b.sequence);
  const doneStopIds = opts.reoptimize ? bySeq.filter(isDone).map((s) => s.id) : [];
  const candidates = bySeq.filter((s) => !doneStopIds.includes(s.id));
  const skippedStopIds = candidates.filter((s) => !hasCoords(s)).map((s) => s.id);
  const plannable = candidates.filter(hasCoords);

  let lockedStopIds: string[] = [];
  if (opts.reoptimize) {
    const current = plannable.find((s) => s.status === 'en_route');
    // Vastgezette stops behouden hun onderlinge volgorde direct na de huidige bestemming.
    const locked = plannable.filter((s) => s.locked && s.id !== current?.id);
    lockedStopIds = [...(current ? [current.id] : []), ...locked.map((s) => s.id)];
  } else {
    lockedStopIds = plannable.filter((s) => s.locked).map((s) => s.id);
  }

  let origin: LatLng | undefined = opts.origin;
  if (!origin && opts.reoptimize) {
    const lastDone = [...route.stops].filter((s) => isDone(s) && hasCoords(s)).sort((a, b) => (a.completedAt ?? '').localeCompare(b.completedAt ?? '')).pop();
    if (lastDone) origin = { lat: lastDone.lat!, lng: lastDone.lng! };
  }
  if (!origin && route.start) origin = { lat: route.start.lat, lng: route.start.lng };

  const nodes: PlanNode[] = [];
  const points: LatLng[] = [];
  if (origin) {
    nodes.push({ kind: 'origin' });
    points.push(origin);
  } else if (plannable.length) {
    // Geen vertrekpunt bekend: de eerste stop (invoervolgorde) wordt het vertrekpunt.
    const first = [...plannable].sort((a, b) => a.originalSequence - b.originalSequence)[0];
    nodes.push({ kind: 'stop', stopId: first.id });
    points.push({ lat: first.lat!, lng: first.lng! });
  }
  for (const s of plannable) {
    if (nodes[0]?.kind === 'stop' && (nodes[0] as { stopId: string }).stopId === s.id) continue;
    nodes.push({ kind: 'stop', stopId: s.id });
    points.push({ lat: s.lat!, lng: s.lng! });
  }
  if (route.end) {
    nodes.push({ kind: 'end' });
    points.push({ lat: route.end.lat, lng: route.end.lng });
  }
  return { points, nodes, doneStopIds, lockedStopIds, skippedStopIds };
}

/** Minuten sinds middernacht van een moment in een tijdzone. */
export function localMinutes(date: Date, timeZone = 'Europe/Amsterdam'): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return (get('hour') % 24) * 60 + get('minute') + get('second') / 60;
}

function buildProblem(route: Route, pp: PlanningPoints, matrix: TravelMatrix, departure: Date, opts: PlanOptions): SolverProblem {
  const stopMap = new Map(route.stops.map((s) => [s.id, s]));
  const hasEnd = pp.nodes[pp.nodes.length - 1]?.kind === 'end';
  const n = pp.nodes.length - 1 - (hasEnd ? 1 : 0);
  const depMin = localMinutes(departure, opts.timeZone);
  const serviceSec: number[] = [];
  const windows: ([number, number] | null)[] = [];
  pp.nodes.forEach((node, idx) => {
    if (node.kind !== 'stop') {
      serviceSec[idx] = 0;
      windows[idx] = null;
      return;
    }
    const s = stopMap.get(node.stopId)!;
    serviceSec[idx] = s.serviceTimeSec;
    const a = parseHHMM(s.timeWindowStart), b = parseHHMM(s.timeWindowEnd);
    windows[idx] = a !== undefined || b !== undefined ? [((a ?? 0) - depMin) * 60, ((b ?? 24 * 60) - depMin) * 60] : null;
  });
  // Pauzes: bij herberekening is een deel van de werktijd al verstreken.
  const elapsedSec = opts.reoptimize ? Math.max(0, (departure.getTime() - new Date(route.startTime).getTime()) / 1000) : 0;
  const breaks = route.breaks
    .map((b) => ({ afterSec: b.afterMinutes * 60 - elapsedSec, durationSec: b.durationMinutes * 60 }))
    .filter((b) => b.afterSec > 0);
  const lockedIdx = pp.lockedStopIds
    .map((id) => pp.nodes.findIndex((nd) => nd.kind === 'stop' && nd.stopId === id))
    .filter((i) => i > 0);
  return {
    durations: matrix.durations,
    distances: matrix.distances,
    n,
    hasEnd,
    serviceSec,
    windows,
    breaks,
    mode: route.mode,
    fixedPrefix: lockedIdx,
    timeLimitMs: opts.timeLimitMs,
  };
}

/**
 * Lijstvolgorde: de stops in de volgorde waarin ze zijn ingevoerd/gescand (originalSequence).
 * De huidige bestemming blijft eerst; stops die later opnieuw moeten ('retry') gaan achteraan.
 */
function listOrderNodes(route: Route, pp: PlanningPoints): number[] {
  const byId = new Map(route.stops.map((s) => [s.id, s]));
  const current = new Set(pp.lockedStopIds.filter((id) => byId.get(id)?.status === 'en_route'));
  return pp.nodes
    .map((nd, idx) => ({ nd, idx }))
    .filter(({ nd, idx }) => nd.kind === 'stop' && idx !== 0)
    .map(({ nd, idx }) => ({ s: byId.get((nd as { stopId: string }).stopId)!, idx }))
    .sort(
      (a, b) =>
        Number(current.has(b.s.id)) - Number(current.has(a.s.id)) ||
        Number(a.s.status === 'retry') - Number(b.s.status === 'retry') ||
        a.s.originalSequence - b.s.originalSequence,
    )
    .map(({ idx }) => idx);
}

/** Controleer of een externe volgorde elke stop exact één keer bevat en de vaste prefix respecteert. */
export function isValidOrder(problem: SolverProblem, order: number[]): boolean {
  if (order.length !== problem.n) return false;
  const seen = new Set(order);
  if (seen.size !== problem.n || order.some((i) => !Number.isInteger(i) || i < 1 || i > problem.n)) return false;
  return (problem.fixedPrefix ?? []).every((node, idx) => order[idx] === node);
}

/** Het solverprobleem zoals planRoute het opbouwt — voor externe solvers (OR-Tools). */
export function buildSolverProblem(route: Route, matrix: TravelMatrix, opts: PlanOptions = {}): SolverProblem {
  const pp = planningPoints(route, opts);
  const departure = opts.departure ?? (opts.reoptimize ? new Date() : new Date(route.startTime));
  return buildProblem(route, pp, matrix, departure, opts);
}

function toMetrics(s: Schedule, departure: Date, stopCount: number, originServiceSec = 0): RouteMetrics {
  const end = new Date(departure.getTime() + (s.endSec + originServiceSec) * 1000);
  return {
    totalDistanceM: Math.round(s.totalDistanceM),
    totalDriveSec: Math.round(s.totalDriveSec),
    totalServiceSec: Math.round(s.totalServiceSec + originServiceSec),
    totalBreakSec: Math.round(s.totalBreakSec),
    totalWaitSec: Math.round(s.totalWaitSec),
    totalDurationSec: Math.round(s.endSec + originServiceSec),
    startTime: departure.toISOString(),
    endTime: end.toISOString(),
    stopCount,
    lateStops: s.lateNodes.length,
  };
}

export interface PlanResult {
  route: Route;
  /** Volgorde van stop-id's van de geplande (resterende) stops. */
  plannedStopIds: string[];
  elapsedMs: number;
  iterations: number;
}

/**
 * Optimaliseer een route (of de resterende route) met een reistijdmatrix die hoort bij planningPoints(route, opts).
 * Geeft een NIEUW route-object terug; het origineel wordt niet gewijzigd.
 */
export function planRoute(route: Route, matrix: TravelMatrix, opts: PlanOptions = {}): PlanResult {
  const pp = planningPoints(route, opts);
  if (matrix.durations.length !== pp.points.length) {
    throw new Error(`Matrixgrootte (${matrix.durations.length}) past niet bij het aantal planningspunten (${pp.points.length}).`);
  }
  const departure = opts.departure ?? (opts.reoptimize ? new Date() : new Date(route.startTime));
  const problem = buildProblem(route, pp, matrix, departure, opts);
  const keepOrder = opts.keepOrder ?? route.keepOrder ?? false;
  const listOrder = keepOrder ? listOrderNodes(route, pp) : undefined;
  const result = listOrder
    ? { order: listOrder, schedule: simulate({ ...problem, fixedPrefix: [] }, listOrder), elapsedMs: 0, iterations: 0, objective: 0 }
    : opts.presetOrder && isValidOrder(problem, opts.presetOrder)
      ? { order: opts.presetOrder, schedule: simulate(problem, opts.presetOrder), elapsedMs: 0, iterations: 0, objective: 0 }
      : solve(problem);
  const stopMap = new Map(route.stops.map((s) => [s.id, { ...s }]));
  const nodeStop = (idx: number) => {
    const nd = pp.nodes[idx];
    return nd.kind === 'stop' ? nd.stopId : undefined;
  };

  // Als het vertrekpunt zelf een stop is, komt die als eerste.
  const originStopId = nodeStop(0);
  const originStop = originStopId ? stopMap.get(originStopId) : undefined;
  const plannedStopIds = [...(originStopId ? [originStopId] : []), ...result.order.map((i) => nodeStop(i)!)];

  // Nieuwe volgorde: afgehandelde stops eerst (op volgorde van afronding), dan de planning, dan ongeocodeerde stops.
  const done = pp.doneStopIds
    .map((id) => stopMap.get(id)!)
    .sort((a, b) => (a.completedAt ?? '').localeCompare(b.completedAt ?? '') || a.sequence - b.sequence);
  let seq = 1;
  for (const s of done) s.sequence = seq++;
  const originServiceSec = originStop ? originStop.serviceTimeSec : 0;
  if (originStop) {
    originStop.eta = departure.toISOString();
  }
  const scheduleByNode = new Map(result.schedule.entries.map((e) => [e.node, e]));
  for (const id of plannedStopIds) {
    const s = stopMap.get(id)!;
    s.sequence = seq++;
    const nodeIdx = pp.nodes.findIndex((nd) => nd.kind === 'stop' && nd.stopId === id);
    const e = scheduleByNode.get(nodeIdx);
    if (e) s.eta = new Date(departure.getTime() + (e.arrivalSec + e.waitSec + originServiceSec) * 1000).toISOString();
    s.updatedAt = nowIso();
  }
  for (const id of pp.skippedStopIds) {
    const s = stopMap.get(id)!;
    s.sequence = seq++;
    s.eta = undefined;
  }

  const metrics = toMetrics(result.schedule, departure, plannedStopIds.length, originServiceSec);

  // Vergelijking met de oorspronkelijke volgorde (bij nieuwe optimalisatie: invoervolgorde; bij herberekening: vorige volgorde).
  const baselineOrder = pp.nodes
    .map((nd, idx) => ({ nd, idx }))
    .filter(({ nd, idx }) => nd.kind === 'stop' && idx !== 0)
    .sort((a, b) => {
      const sa = route.stops.find((s) => s.id === (a.nd as { stopId: string }).stopId)!;
      const sb = route.stops.find((s) => s.id === (b.nd as { stopId: string }).stopId)!;
      return opts.reoptimize ? sa.sequence - sb.sequence : sa.originalSequence - sb.originalSequence;
    })
    .map(({ idx }) => idx);
  const baseline = toMetrics(simulate({ ...problem, fixedPrefix: [] }, baselineOrder), departure, plannedStopIds.length, originServiceSec);
  const savedSec = baseline.totalDurationSec - metrics.totalDurationSec;
  const comparison: RouteComparison = {
    original: baseline,
    optimized: metrics,
    savedSec,
    savedM: baseline.totalDistanceM - metrics.totalDistanceM,
    savedPct: baseline.totalDurationSec > 0 ? Math.round((savedSec / baseline.totalDurationSec) * 1000) / 10 : 0,
  };

  const warnings: RouteWarning[] = [];
  if (matrix.isMock)
    warnings.push({ code: 'mock_routing', message: 'MOCKMODUS: afstanden en rijtijden zijn benaderd (geen echte routeprovider geconfigureerd). Niet gebruiken voor echte planning.' });
  else if (!matrix.trafficAware)
    warnings.push({ code: 'no_traffic_data', message: `Rijtijden via ${matrix.provider} zijn gebaseerd op het wegennet zonder live verkeersinformatie.` });
  if (route.stops.some((s) => s.geocodeProvider === 'mock'))
    warnings.push({ code: 'mock_geocoding', message: 'MOCKMODUS: coördinaten zijn benaderd, niet echt gegeocodeerd.' });
  if (pp.skippedStopIds.length)
    warnings.push({ code: 'ungeocoded_stops', message: `${pp.skippedStopIds.length} stop(s) zonder geldige locatie zijn niet ingepland.`, stopIds: pp.skippedStopIds });
  if (result.schedule.lateNodes.length) {
    const ids = result.schedule.lateNodes.map((i) => nodeStop(i)).filter(Boolean) as string[];
    warnings.push({ code: 'time_window_violation', message: `${ids.length} stop(s) worden buiten het tijdvenster bereikt.`, stopIds: ids });
  }
  if (result.schedule.totalBreakSec > 0)
    warnings.push({ code: 'break_inserted', message: `Pauze ingepland (${formatDuration(result.schedule.totalBreakSec)}).` });
  if (metrics.totalDurationSec > 10 * 3600)
    warnings.push({ code: 'long_route', message: `De route duurt ${formatDuration(metrics.totalDurationSec)} — langer dan 10 uur.` });
  if (matrix.unreachable.length)
    warnings.push({ code: 'partial_matrix', message: `${matrix.unreachable.length} verbinding(en) zonder route gevonden; controleer de betreffende adressen.` });

  const stops = [...stopMap.values()].sort((a, b) => a.sequence - b.sequence);
  const newRoute: Route = {
    ...route,
    stops,
    metrics,
    comparison,
    warnings,
    status: route.status === 'draft' ? 'optimized' : route.status,
    routingProvider: matrix.provider,
    geometry: undefined,
    updatedAt: nowIso(),
    version: route.version + 1,
  };
  return { route: newRoute, plannedStopIds, elapsedMs: result.elapsedMs, iterations: result.iterations };
}
