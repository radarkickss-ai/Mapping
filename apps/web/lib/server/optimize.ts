import 'server-only';
import { buildSolverProblem, MatrixCache, planningPoints, planRoute, subMatrix, type PlanOptions, type Route, type TravelMatrix } from '@swiftroute/core';
import { services } from './providers';

/**
 * Haal de reistijdmatrix op. Bij herberekening wordt eerst geprobeerd de matrix uit de cache
 * van de volledige route te snijden (geen nieuwe API-kosten als het vertrekpunt een bekende stop is).
 */
async function getMatrix(route: Route, opts: PlanOptions): Promise<{ matrix: TravelMatrix; cached: boolean }> {
  const { routing, matrixCache } = services();
  const pp = planningPoints(route, opts);
  const key = MatrixCache.key(routing.name, pp.points);
  const hit = matrixCache.get(key);
  if (hit) return { matrix: hit, cached: true };

  // Superset-hergebruik: alle punten aanwezig in de laatst opgehaalde matrix van deze route?
  const full = matrixCache.get(`route:${route.id}`) as (TravelMatrix & { pointKeys?: string[] }) | undefined;
  if (full?.pointKeys) {
    const idx = pp.points.map((p) => full.pointKeys!.indexOf(`${p.lat.toFixed(5)},${p.lng.toFixed(5)}`));
    if (idx.every((i) => i >= 0)) return { matrix: subMatrix(full, idx), cached: true };
  }

  const matrix = await routing.matrix(pp.points, { departureTime: opts.departure, vehicle: route.vehicle });
  matrixCache.set(key, matrix);
  matrixCache.set(`route:${route.id}`, { ...matrix, pointKeys: pp.points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`) } as TravelMatrix);
  return { matrix, cached: false };
}

/** Optioneel: laat de OR-Tools-service de volgorde bepalen (VRP met tijdvensters). */
async function orToolsOrder(route: Route, matrix: TravelMatrix, opts: PlanOptions): Promise<number[] | undefined> {
  const url = process.env.OPTIMIZER_SERVICE_URL;
  if (!url) return undefined;
  try {
    const problem = buildSolverProblem(route, matrix, opts);
    const res = await fetch(`${url.replace(/\/$/, '')}/solve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(process.env.OPTIMIZER_SERVICE_TOKEN ? { Authorization: `Bearer ${process.env.OPTIMIZER_SERVICE_TOKEN}` } : {}) },
      body: JSON.stringify({ ...problem, timeLimitMs: Math.min(10000, 1000 + problem.n * 40) }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { order?: number[] };
    return body.order;
  } catch {
    return undefined; // terugvallen op de ingebouwde solver
  }
}

export async function optimizeWithProviders(route: Route, opts: PlanOptions & { geometry?: boolean }) {
  const { routing } = services();
  const { matrix, cached } = await getMatrix(route, opts);
  const presetOrder = route.keepOrder ? undefined : await orToolsOrder(route, matrix, opts);
  const result = planRoute(route, matrix, { ...opts, presetOrder, timeLimitMs: opts.timeLimitMs ?? (opts.reoptimize ? 800 : Math.min(4000, 500 + route.stops.length * 25)) });
  let out = result.route;
  if (opts.geometry !== false) {
    try {
      const pp = planningPoints(route, opts);
      const stopById = new Map(out.stops.map((s) => [s.id, s]));
      const pts = [
        ...(pp.nodes[0]?.kind === 'origin' ? [pp.points[0]] : []),
        ...result.plannedStopIds.map((id) => ({ lat: stopById.get(id)!.lat!, lng: stopById.get(id)!.lng! })),
        ...(route.end ? [{ lat: route.end.lat, lng: route.end.lng }] : []),
      ];
      if (pts.length >= 2) out = { ...out, geometry: (await routing.route(pts, { vehicle: route.vehicle })).coordinates };
    } catch {
      out = { ...out, warnings: [...out.warnings, { code: 'partial_matrix', message: 'De routelijn kon niet worden opgehaald; volgorde en tijden zijn wel berekend.' }] };
    }
  }
  return { route: out, plannedStopIds: result.plannedStopIds, elapsedMs: result.elapsedMs, matrixCached: cached, solver: presetOrder ? 'or-tools' : 'swiftroute-ils' };
}
