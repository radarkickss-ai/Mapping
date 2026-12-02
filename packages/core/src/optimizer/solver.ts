import type { OptimizationMode } from '../types';

/**
 * Kern-solver voor het enkel-voertuig routeprobleem (TSP / VRP met tijdvensters en pauzes).
 *
 * Knopen: 0 = vertrekpunt (depot of huidige positie), 1..n = stops, optioneel n+1 = eindpunt.
 * Het algoritme:
 *   1. Constructie: nearest neighbour én cheapest insertion (bij tijdvensters: deadline-gestuurd).
 *   2. Lokale zoekverbetering: 2-opt (asymmetrisch, O(1) delta via prefixsommen), Or-opt (segmenten 1-3) en swap.
 *   3. Iterated Local Search met double-bridge-perturbatie zolang er tijdsbudget is.
 * Deterministisch dankzij een geseede PRNG, zodat dezelfde invoer dezelfde route geeft.
 */

export interface SolverProblem {
  durations: number[][];
  distances: number[][];
  /** Aantal stopknopen (1..n). */
  n: number;
  /** Is knoop n+1 een vast eindpunt? */
  hasEnd: boolean;
  /** Servicetijd per knoop (index = knoop). */
  serviceSec: number[];
  /** Tijdvenster per knoop in seconden t.o.v. vertrek, of null. */
  windows: ([number, number] | null)[];
  breaks: { afterSec: number; durationSec: number }[];
  mode: OptimizationMode;
  /** Knopen die als eerste, in deze volgorde, bezocht moeten worden (route-locking). */
  fixedPrefix?: number[];
  timeLimitMs?: number;
  seed?: number;
}

export interface ScheduleEntry {
  node: number;
  arrivalSec: number;
  waitSec: number;
  breakSec: number;
  departureSec: number;
  lateSec: number;
  legDistanceM: number;
  legDurationSec: number;
}

export interface Schedule {
  entries: ScheduleEntry[];
  totalDistanceM: number;
  totalDriveSec: number;
  totalServiceSec: number;
  totalWaitSec: number;
  totalBreakSec: number;
  totalLateSec: number;
  lateNodes: number[];
  endSec: number;
}

export interface SolverResult {
  order: number[];
  schedule: Schedule;
  objective: number;
  iterations: number;
  elapsedMs: number;
}

const LATE_PENALTY = 50; // per seconde te laat — tijdvensters wegen zwaar
const SMART_DISTANCE_WEIGHT = 0.03; // 1 km ≈ 30 s in de slimme modus (brandstof/slijtage)

export function costMatrix(p: SolverProblem): number[][] {
  const size = p.durations.length;
  const c: number[][] = [];
  for (let i = 0; i < size; i++) {
    const row = new Array<number>(size);
    for (let j = 0; j < size; j++) {
      const dur = p.durations[i][j], dist = p.distances[i][j];
      row[j] = p.mode === 'fastest' ? dur + dist * 1e-4 : p.mode === 'shortest' ? dist + dur * 1e-3 : dur + dist * SMART_DISTANCE_WEIGHT;
    }
    c.push(row);
  }
  return c;
}

/** Simuleer de route: aankomsttijden, wachttijd, pauzes en vertraging per knoop. */
export function simulate(p: SolverProblem, order: number[]): Schedule {
  const breaks = [...p.breaks].sort((a, b) => a.afterSec - b.afterSec);
  let bi = 0;
  let t = 0, prev = 0;
  const entries: ScheduleEntry[] = [];
  let dist = 0, drive = 0, service = 0, wait = 0, brk = 0, late = 0;
  const lateNodes: number[] = [];
  const visit = [...order, ...(p.hasEnd ? [p.n + 1] : [])];
  for (const node of visit) {
    const legDur = p.durations[prev][node], legDist = p.distances[prev][node];
    t += legDur;
    drive += legDur;
    dist += legDist;
    let breakSec = 0;
    while (bi < breaks.length && t >= breaks[bi].afterSec) {
      breakSec += breaks[bi].durationSec;
      bi++;
    }
    t += breakSec;
    brk += breakSec;
    const arrival = t;
    let w = 0, l = 0;
    const win = p.windows[node];
    if (win) {
      if (t < win[0]) {
        w = win[0] - t;
        t = win[0];
      }
      if (t > win[1]) {
        l = t - win[1];
        lateNodes.push(node);
      }
    }
    wait += w;
    late += l;
    const s = p.serviceSec[node] ?? 0;
    t += s;
    service += s;
    entries.push({ node, arrivalSec: arrival, waitSec: w, breakSec, departureSec: t, lateSec: l, legDistanceM: legDist, legDurationSec: legDur });
    prev = node;
  }
  return { entries, totalDistanceM: dist, totalDriveSec: drive, totalServiceSec: service, totalWaitSec: wait, totalBreakSec: brk, totalLateSec: late, lateNodes, endSec: t };
}

export function objective(p: SolverProblem, order: number[], c: number[][]): number {
  // Vaste kosten (service, pauzes) zitten in alle varianten; arc-kosten + wachten + vertraging bepalen de keuze.
  let cost = 0, prev = 0;
  for (const node of order) {
    cost += c[prev][node];
    prev = node;
  }
  if (p.hasEnd) cost += c[prev][p.n + 1];
  if (!hasWindows(p)) return cost;
  const s = simulate(p, order);
  return cost + s.totalLateSec * LATE_PENALTY + (p.mode === 'shortest' ? 0 : s.totalWaitSec);
}

function hasWindows(p: SolverProblem): boolean {
  return p.windows.some((w) => w !== null);
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Nearest neighbour vanaf het laatste vaste punt. */
function nearestNeighbour(free: number[], from: number, c: number[][]): number[] {
  const left = new Set(free);
  const out: number[] = [];
  let cur = from;
  while (left.size) {
    let best = -1, bc = Infinity;
    for (const j of left) if (c[cur][j] < bc) { bc = c[cur][j]; best = j; }
    out.push(best);
    left.delete(best);
    cur = best;
  }
  return out;
}

/** Cheapest insertion: voeg telkens de stop in op de goedkoopste plek. */
function cheapestInsertion(free: number[], from: number, end: number | null, c: number[][]): number[] {
  if (free.length === 0) return [];
  const left = new Set(free);
  // begin met de verste stop vanaf het vertrekpunt (farthest-insertion seed geeft betere structuur)
  let seed = free[0];
  for (const j of free) if (c[from][j] > c[from][seed]) seed = j;
  const tour = [seed];
  left.delete(seed);
  while (left.size) {
    let bestNode = -1, bestPos = 0, bestDelta = Infinity;
    for (const j of left) {
      for (let k = 0; k <= tour.length; k++) {
        const a = k === 0 ? from : tour[k - 1];
        const b = k === tour.length ? end : tour[k];
        const delta = c[a][j] + (b === null ? 0 : c[j][b] - c[a][b]);
        if (delta < bestDelta) { bestDelta = delta; bestNode = j; bestPos = k; }
      }
    }
    tour.splice(bestPos, 0, bestNode);
    left.delete(bestNode);
  }
  return tour;
}

/** Deadline-gestuurde constructie voor tijdvensters: kies telkens de stop met de laagste "urgentie-kosten". */
function windowAwareConstruction(p: SolverProblem, free: number[], from: number, startT: number, c: number[][]): number[] {
  const left = new Set(free);
  const out: number[] = [];
  let cur = from, t = startT;
  while (left.size) {
    let best = -1, bs = Infinity;
    for (const j of left) {
      const arr = t + p.durations[cur][j];
      const w = p.windows[j];
      const slack = w ? w[1] - arr : 4 * 3600;
      const wait = w ? Math.max(0, w[0] - arr) : 0;
      const score = c[cur][j] + wait * 1.5 + (slack < 0 ? -slack * LATE_PENALTY : 0) + Math.min(slack, 4 * 3600) * 0.15;
      if (score < bs) { bs = score; best = j; }
    }
    const w = p.windows[best];
    t += p.durations[cur][best];
    if (w && t < w[0]) t = w[0];
    t += p.serviceSec[best] ?? 0;
    out.push(best);
    left.delete(best);
    cur = best;
  }
  return out;
}

interface LsContext {
  p: SolverProblem;
  c: number[][];
  prefixLen: number; // aantal vaste knopen aan het begin van `order`
  windows: boolean;
  deadline: number;
}

/** Path cost helpers voor O(1) 2-opt delta's op asymmetrische matrices. */
function pathCost(order: number[], ctx: LsContext): number {
  return objective(ctx.p, order, ctx.c);
}

function twoOpt(order: number[], ctx: LsContext): boolean {
  const { c, p } = ctx;
  const n = order.length;
  const path = [0, ...order];
  const end = p.hasEnd ? p.n + 1 : -1;
  if (ctx.windows) {
    let base = pathCost(order, ctx);
    let improved = false;
    for (let i = ctx.prefixLen; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        const cand = order.slice(0, i).concat(order.slice(i, j + 1).reverse(), order.slice(j + 1));
        const cost = pathCost(cand, ctx);
        if (cost < base - 1e-6) {
          order.splice(0, n, ...cand);
          base = cost;
          improved = true;
        }
      }
      if (Date.now() > ctx.deadline) break;
    }
    return improved;
  }
  // Prefixsommen voorwaarts (F) en achterwaarts (R) over het pad.
  const F = new Array<number>(path.length).fill(0);
  const R = new Array<number>(path.length).fill(0);
  for (let k = 1; k < path.length; k++) {
    F[k] = F[k - 1] + c[path[k - 1]][path[k]];
    R[k] = R[k - 1] + c[path[k]][path[k - 1]];
  }
  let bestDelta = -1e-6, bi = -1, bj = -1;
  // posities in path: 1..n; vaste prefix bezet posities 1..prefixLen
  for (let i = ctx.prefixLen + 1; i < path.length - 1; i++) {
    const a = path[i - 1];
    for (let j = i + 1; j < path.length; j++) {
      const b = j + 1 < path.length ? path[j + 1] : end;
      const oldC = c[a][path[i]] + (F[j] - F[i]) + (b >= 0 ? c[path[j]][b] : 0);
      const newC = c[a][path[j]] + (R[j] - R[i]) + (b >= 0 ? c[path[i]][b] : 0);
      const d = newC - oldC;
      if (d < bestDelta) { bestDelta = d; bi = i; bj = j; }
    }
  }
  if (bi < 0) return false;
  const seg = order.slice(bi - 1, bj).reverse();
  order.splice(bi - 1, seg.length, ...seg);
  return true;
}

function orOpt(order: number[], ctx: LsContext): boolean {
  const { c, p } = ctx;
  const n = order.length;
  const end = p.hasEnd ? p.n + 1 : -1;
  const at = (k: number) => (k < 0 ? 0 : k >= n ? end : order[k]);
  let base = ctx.windows ? pathCost(order, ctx) : 0;
  for (let len = 1; len <= 3; len++) {
    for (let i = ctx.prefixLen; i + len <= n; i++) {
      const s0 = order[i], s1 = order[i + len - 1];
      const prev = at(i - 1), next = at(i + len);
      const removeGain = next >= 0 ? c[prev][s0] + c[s1][next] - c[prev][next] : c[prev][s0];
      for (let k = ctx.prefixLen - 1; k < n; k++) {
        if (k >= i - 1 && k < i + len) continue;
        if (ctx.windows) {
          const seg = order.slice(i, i + len);
          const rest = order.slice(0, i).concat(order.slice(i + len));
          const insertAt = k < i ? k + 1 : k + 1 - len;
          const cand = rest.slice(0, insertAt).concat(seg, rest.slice(insertAt));
          const cost = pathCost(cand, ctx);
          if (cost < base - 1e-6) {
            order.splice(0, n, ...cand);
            return true;
          }
          continue;
        }
        const a = at(k), b = at(k + 1);
        const insertCost = c[a][s0] + (b >= 0 ? c[s1][b] - c[a][b] : 0);
        if (insertCost - removeGain < -1e-6) {
          const seg = order.splice(i, len);
          const insertAt = k < i ? k + 1 : k + 1 - len;
          order.splice(insertAt, 0, ...seg);
          return true;
        }
      }
      if (Date.now() > ctx.deadline) return false;
    }
    base = ctx.windows ? pathCost(order, ctx) : 0;
  }
  return false;
}

function localSearch(order: number[], ctx: LsContext): void {
  let guard = 0;
  while (Date.now() < ctx.deadline && guard++ < 10000) {
    if (twoOpt(order, ctx)) continue;
    if (orOpt(order, ctx)) continue;
    break;
  }
}

function doubleBridge(order: number[], prefixLen: number, rnd: () => number): number[] {
  const free = order.slice(prefixLen);
  const n = free.length;
  if (n < 8) {
    // kleine routes: willekeurige swap
    const a = Math.floor(rnd() * n), b = Math.floor(rnd() * n);
    [free[a], free[b]] = [free[b], free[a]];
    return order.slice(0, prefixLen).concat(free);
  }
  const pos = [1 + Math.floor(rnd() * (n / 4)), 0, 0];
  pos[1] = pos[0] + 1 + Math.floor(rnd() * (n / 4));
  pos[2] = pos[1] + 1 + Math.floor(rnd() * (n / 4));
  const [p1, p2, p3] = pos;
  const out = free.slice(0, p1).concat(free.slice(p3), free.slice(p2, p3), free.slice(p1, p2));
  return order.slice(0, prefixLen).concat(out);
}

export function solve(p: SolverProblem): SolverResult {
  const started = Date.now();
  const timeLimit = p.timeLimitMs ?? Math.min(5000, 300 + p.n * 15);
  const deadline = started + timeLimit;
  const c = costMatrix(p);
  const prefix = (p.fixedPrefix ?? []).filter((x) => x >= 1 && x <= p.n);
  const prefixSet = new Set(prefix);
  const free: number[] = [];
  for (let i = 1; i <= p.n; i++) if (!prefixSet.has(i)) free.push(i);
  const windows = hasWindows(p);
  const ctx: LsContext = { p, c, prefixLen: prefix.length, windows, deadline };
  const from = prefix.length ? prefix[prefix.length - 1] : 0;
  const end = p.hasEnd ? p.n + 1 : null;

  if (p.n === 0) {
    const schedule = simulate(p, []);
    return { order: [], schedule, objective: objective(p, [], c), iterations: 0, elapsedMs: Date.now() - started };
  }

  const startT = prefix.length ? simulate(p, prefix).endSec : 0;
  const candidates: number[][] = [
    prefix.concat(nearestNeighbour(free, from, c)),
    prefix.concat(cheapestInsertion(free, from, end, c)),
  ];
  if (windows) candidates.push(prefix.concat(windowAwareConstruction(p, free, from, startT, c)));

  let best: number[] = candidates[0];
  let bestObj = Infinity;
  for (const cand of candidates) {
    localSearch(cand, ctx);
    const o = objective(p, cand, c);
    if (o < bestObj) { bestObj = o; best = cand; }
  }

  // Iterated Local Search
  const rnd = mulberry32(p.seed ?? 42);
  let current = best.slice();
  let currentObj = bestObj;
  let iterations = 0;
  if (free.length >= 4) {
    while (Date.now() < deadline) {
      iterations++;
      const cand = doubleBridge(current, prefix.length, rnd);
      localSearch(cand, ctx);
      const o = objective(p, cand, c);
      if (o < currentObj - 1e-6) {
        current = cand;
        currentObj = o;
        if (o < bestObj - 1e-6) { best = cand.slice(); bestObj = o; }
      } else if (rnd() < 0.05) {
        current = best.slice(); // af en toe terug naar de beste oplossing
        currentObj = bestObj;
      }
    }
  }

  return { order: best, schedule: simulate(p, best), objective: bestObj, iterations, elapsedMs: Date.now() - started };
}
