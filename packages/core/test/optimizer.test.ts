import { describe, expect, it } from 'vitest';
import { changeStopStatus, costMatrix, MockRoutingProvider, moveStop, objective, planningPoints, planRoute, simulate, solve, type SolverProblem } from '../src';
import { buildRoute, mockMatrixFor } from './fixtures';

function randomProblem(n: number, seed = 1): SolverProblem {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const pts = Array.from({ length: n + 1 }, () => ({ x: rnd() * 10000, y: rnd() * 10000 }));
  // asymmetrische matrix (eenrichtingsverkeer): heen en terug verschillen
  const d = pts.map((a, i) => pts.map((b, j) => (i === j ? 0 : Math.hypot(a.x - b.x, a.y - b.y) * (i < j ? 1 : 1.25))));
  return { durations: d.map((r) => r.map((v) => v / 8)), distances: d, n, hasEnd: false, serviceSec: new Array(n + 1).fill(60), windows: new Array(n + 1).fill(null), breaks: [], mode: 'fastest', timeLimitMs: 300 };
}

function permutations(arr: number[]): number[][] {
  if (arr.length <= 1) return [arr];
  return arr.flatMap((x, i) => permutations([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p]));
}

describe('solver', () => {
  it('vindt het optimum voor kleine (asymmetrische) problemen', () => {
    for (const seed of [1, 2, 3]) {
      const p = randomProblem(7, seed);
      const c = costMatrix(p);
      const best = Math.min(...permutations([1, 2, 3, 4, 5, 6, 7]).map((o) => objective(p, o, c)));
      const r = solve(p);
      expect(r.objective).toBeCloseTo(best, 6);
    }
  });

  it('bezoekt elke stop exact één keer', () => {
    const r = solve(randomProblem(50));
    expect([...r.order].sort((a, b) => a - b)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it('respecteert tijdvensters waar mogelijk', () => {
    const p = randomProblem(12, 5);
    // stop 12 moet in het eerste kwartier, stop 1 pas na 1 uur
    p.windows[12] = [0, 900];
    p.windows[1] = [3600, 7200];
    const r = solve(p);
    expect(r.schedule.totalLateSec).toBe(0);
    expect(r.order.indexOf(12)).toBeLessThan(r.order.indexOf(1));
    const e1 = r.schedule.entries.find((e) => e.node === 1)!;
    expect(e1.arrivalSec + e1.waitSec).toBeGreaterThanOrEqual(3600);
  });

  it('houdt de vaste prefix (route-locking) aan', () => {
    const p = { ...randomProblem(20, 9), fixedPrefix: [17, 3, 8] };
    const r = solve(p);
    expect(r.order.slice(0, 3)).toEqual([17, 3, 8]);
  });

  it('plant pauzes in en verlengt de route', () => {
    const p = randomProblem(30, 4);
    const without = simulate(p, solve(p).order).endSec;
    const withBreak = solve({ ...p, breaks: [{ afterSec: 600, durationSec: 1800 }] });
    expect(withBreak.schedule.totalBreakSec).toBe(1800);
    expect(withBreak.schedule.endSec).toBeGreaterThan(without);
  });

  it('kortste en snelste modus optimaliseren verschillende doelen', () => {
    const p = randomProblem(25, 11);
    // maak afstand en tijd tegenstrijdig: snelweg-achtige verbindingen zijn lang maar snel
    p.durations = p.distances.map((r, i) => r.map((v, j) => (i === j ? 0 : (i + j) % 3 === 0 ? v / 20 : v / 5)));
    const fast = solve({ ...p, mode: 'fastest' });
    const short = solve({ ...p, mode: 'shortest' });
    expect(fast.schedule.totalDriveSec).toBeLessThanOrEqual(short.schedule.totalDriveSec);
    expect(short.schedule.totalDistanceM).toBeLessThanOrEqual(fast.schedule.totalDistanceM);
  });
});

describe('route-optimalisatie (60 en 100 adressen)', () => {
  for (const n of [60, 100]) {
    it(`optimaliseert ${n} adressen binnen enkele seconden en verslaat de invoervolgorde`, async () => {
      const route = await buildRoute(n);
      const matrix = await mockMatrixFor(route);
      const t0 = Date.now();
      const { route: out, plannedStopIds } = planRoute(route, matrix, { timeLimitMs: 1500 });
      expect(Date.now() - t0).toBeLessThan(5000);
      expect(plannedStopIds).toHaveLength(n);
      expect(new Set(out.stops.map((s) => s.sequence)).size).toBe(n);
      expect(out.metrics!.stopCount).toBe(n);
      expect(out.comparison!.savedSec).toBeGreaterThan(0);
      expect(out.comparison!.optimized.totalDistanceM).toBeLessThan(out.comparison!.original.totalDistanceM);
      expect(out.stops.every((s) => s.eta)).toBe(true);
      // ETA's lopen op in de volgorde
      const etas = out.stops.map((s) => new Date(s.eta!).getTime());
      expect(etas).toEqual([...etas].sort((a, b) => a - b));
      expect(out.warnings.map((w) => w.code)).toContain('mock_routing');
      expect(out.status).toBe('optimized');
    }, 15000);
  }

  it('lijstvolgorde: niet optimaliseren, wel ETA\'s; maakt een optimalisatie ongedaan', async () => {
    const route = await buildRoute(20);
    const listIds = [...route.stops].sort((a, b) => a.originalSequence - b.originalSequence).map((s) => s.id);
    const optimized = planRoute(route, await mockMatrixFor(route), { timeLimitMs: 300 }).route;
    const optIds = [...optimized.stops].sort((a, b) => a.sequence - b.sequence).map((s) => s.id);
    expect(optIds).not.toEqual(listIds);
    // Optimalisatie ongedaan maken: terug naar de volgorde van de rittenlijst.
    const undone = planRoute({ ...optimized, keepOrder: true }, await mockMatrixFor(optimized)).route;
    expect([...undone.stops].sort((a, b) => a.sequence - b.sequence).map((s) => s.id)).toEqual(listIds);
    expect(undone.stops.every((s) => s.eta)).toBe(true);
    expect(undone.comparison!.savedSec).toBe(0);
  });

  it('lijstvolgorde tijdens de rit: huidige stop eerst, overgeslagen stop achteraan', async () => {
    const route = await buildRoute(8);
    const list = [...route.stops].sort((a, b) => a.originalSequence - b.originalSequence);
    const r = {
      ...route,
      keepOrder: true,
      status: 'active' as const,
      stops: route.stops.map((s) =>
        s.id === list[0].id ? { ...s, status: 'delivered' as const, completedAt: new Date().toISOString() }
        : s.id === list[1].id ? { ...s, status: 'retry' as const }
        : s.id === list[2].id ? { ...s, status: 'en_route' as const }
        : s),
    };
    const opts = { reoptimize: true, origin: { lat: 52.37, lng: 4.9 } };
    const pp = planningPoints(r, opts);
    const out = planRoute(r, await new MockRoutingProvider().matrix(pp.points), opts).route;
    const ids = [...out.stops].sort((a, b) => a.sequence - b.sequence).map((s) => s.id);
    expect(ids).toEqual([list[0].id, list[2].id, ...list.slice(3).map((s) => s.id), list[1].id]);
  });

  it('slaat stops zonder locatie over en waarschuwt', async () => {
    const route = await buildRoute(10);
    route.stops[3] = { ...route.stops[3], lat: undefined, lng: undefined, geocodeStatus: 'failed' };
    const { route: out } = planRoute(route, await mockMatrixFor(route), { timeLimitMs: 200 });
    expect(out.warnings.find((w) => w.code === 'ungeocoded_stops')?.stopIds).toEqual([route.stops[3].id]);
    expect(out.stops[out.stops.length - 1].id).toBe(route.stops[3].id);
  });

  it('rekent met een vast eindpunt', async () => {
    const route = await buildRoute(15, { end: { label: 'Thuis', lat: 52.35, lng: 4.95 } });
    const pp = planningPoints(route);
    expect(pp.nodes[pp.nodes.length - 1].kind).toBe('end');
    const { route: out } = planRoute(route, await new MockRoutingProvider().matrix(pp.points), { timeLimitMs: 200 });
    expect(out.metrics!.stopCount).toBe(15);
  });

  it('geeft een duidelijke fout bij een verkeerde matrix', async () => {
    const route = await buildRoute(5);
    const wrong = await new MockRoutingProvider().matrix([{ lat: 52, lng: 4 }]);
    expect(() => planRoute(route, wrong)).toThrow(/Matrixgrootte/);
  });
});

describe('live herberekening met route-locking', () => {

  it('herberekent alleen de resterende stops', async () => {
    const base = await buildRoute(30);
    let route = planRoute(base, await mockMatrixFor(base), { timeLimitMs: 300 }).route;
    const ordered = [...route.stops].sort((a, b) => a.sequence - b.sequence);
    // eerste stop onderweg, dan 3 leveringen afronden
    route = changeStopStatus(route, ordered[0].id, 'en_route').route;
    for (let i = 0; i < 3; i++) route = changeStopStatus(route, ordered[i].id, 'delivered', { at: `2026-12-02T07:1${i}:00.000Z` }).route;
    const current = route.stops.find((s) => s.status === 'en_route')!;
    expect(current.id).toBe(ordered[3].id);
    // een stop vastzetten
    route = moveStop(route, ordered[20].id, 5, true);
    const opts = { reoptimize: true, origin: { lat: 52.37, lng: 4.9 }, departure: new Date('2026-12-02T08:00:00Z'), timeLimitMs: 300 };
    const pp = planningPoints(route, opts);
    expect(pp.doneStopIds).toHaveLength(3);
    expect(pp.lockedStopIds).toEqual([current.id, ordered[20].id]);
    const { route: re, plannedStopIds } = planRoute(route, await new MockRoutingProvider().matrix(pp.points), opts);
    expect(plannedStopIds).toHaveLength(27);
    expect(plannedStopIds[0]).toBe(current.id);
    expect(plannedStopIds[1]).toBe(ordered[20].id);
    const reOrdered = [...re.stops].sort((a, b) => a.sequence - b.sequence);
    expect(reOrdered.slice(0, 3).map((s) => s.status)).toEqual(['delivered', 'delivered', 'delivered']);
    expect(reOrdered[3].id).toBe(current.id);
    expect(re.stops.filter((s) => s.status === 'delivered')).toHaveLength(3);
  });

  it('een nieuwe levering toevoegen en "opnieuw proberen" wordt meegepland', async () => {
    const base = await buildRoute(8);
    let route = planRoute(base, await mockMatrixFor(base), { timeLimitMs: 100 }).route;
    const first = [...route.stops].sort((a, b) => a.sequence - b.sequence)[0];
    const res = changeStopStatus(route, first.id, 'retry');
    expect(res.needsReoptimization).toBe(true);
    route = res.route;
    const opts = { reoptimize: true, timeLimitMs: 100 };
    const pp = planningPoints(route, opts);
    expect(pp.nodes.some((n) => n.kind === 'stop' && n.stopId === first.id)).toBe(true);
  });
});

describe('externe solver (OR-Tools)', () => {
  it('gebruikt een geldige externe volgorde en weigert een ongeldige', async () => {
    const { buildSolverProblem, isValidOrder } = await import('../src');
    const route = await buildRoute(6);
    const matrix = await mockMatrixFor(route);
    const problem = buildSolverProblem(route, matrix);
    expect(problem.n).toBe(6);
    const reversed = [6, 5, 4, 3, 2, 1];
    expect(isValidOrder(problem, reversed)).toBe(true);
    expect(isValidOrder(problem, [1, 1, 2, 3, 4, 5])).toBe(false);
    const { plannedStopIds } = planRoute(route, matrix, { presetOrder: reversed });
    expect(plannedStopIds).toHaveLength(6);
    expect(plannedStopIds[0]).toBe(route.stops[5].id);
  });
});
