import type { FetchLike } from '../geocoding';
import type { LatLng, VehicleProfile } from '../types';
import { chunk, decodePolyline, haversineM } from '../util';

/**
 * Reistijd/afstand-matrix tussen alle punten, op basis van ECHTE rijroutes
 * (behalve bij de expliciet gemarkeerde MockRoutingProvider).
 * durations[i][j] in seconden, distances[i][j] in meters.
 */
export interface TravelMatrix {
  durations: number[][];
  distances: number[][];
  provider: string;
  isMock: boolean;
  /** Zijn verkeersgegevens meegenomen? */
  trafficAware: boolean;
  /** Paren zonder route (onbereikbaar), als [i, j]. */
  unreachable: [number, number][];
}

export interface RouteGeometry {
  coordinates: [number, number][]; // [lat, lng]
  distanceM: number;
  durationSec: number;
  /** Instructies per stap, voor geïntegreerde navigatie. */
  steps?: NavStep[];
}

export interface NavStep {
  instruction: string;
  distanceM: number;
  durationSec: number;
  location: [number, number];
}

export interface RoutingProvider {
  readonly name: string;
  readonly isMock: boolean;
  readonly trafficAware: boolean;
  matrix(points: LatLng[], opts?: { departureTime?: Date; vehicle?: VehicleProfile }): Promise<TravelMatrix>;
  route(points: LatLng[], opts?: { departureTime?: Date; vehicle?: VehicleProfile; steps?: boolean }): Promise<RouteGeometry>;
}

export class RoutingError extends Error {}

const UNREACHABLE = 1e7;

function emptyMatrix(n: number) {
  return {
    durations: Array.from({ length: n }, () => new Array<number>(n).fill(UNREACHABLE)),
    distances: Array.from({ length: n }, () => new Array<number>(n).fill(UNREACHABLE)),
  };
}

function finalizeMatrix(m: { durations: number[][]; distances: number[][] }): [number, number][] {
  const unreachable: [number, number][] = [];
  for (let i = 0; i < m.durations.length; i++) {
    m.durations[i][i] = 0;
    m.distances[i][i] = 0;
    for (let j = 0; j < m.durations.length; j++) if (i !== j && m.durations[i][j] >= UNREACHABLE) unreachable.push([i, j]);
  }
  return unreachable;
}

/**
 * OSRM (Open Source Routing Machine). Echte wegennetwerk-routes incl. eenrichtingsverkeer en afslagbeperkingen,
 * zonder live verkeer. Gebruik een eigen OSRM-server voor productie (de demoserver is niet voor productie).
 */
export class OsrmProvider implements RoutingProvider {
  readonly name = 'osrm';
  readonly isMock = false;
  readonly trafficAware = false;
  constructor(
    private baseUrl = 'https://router.project-osrm.org',
    private fetchFn: FetchLike = fetch as unknown as FetchLike,
    /** max-table-size van de server (demo: 100). */
    private maxTableSize = 100,
    private profile = 'driving',
  ) {}

  private coords(points: LatLng[]) {
    return points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  }

  async matrix(points: LatLng[]): Promise<TravelMatrix> {
    const n = points.length;
    const m = emptyMatrix(n);
    if (n <= this.maxTableSize) {
      await this.fillBlock(points, [...points.keys()], [...points.keys()], m);
    } else {
      // Blokken van bronnen × bestemmingen zodat elk verzoek binnen max-table-size blijft.
      const half = Math.floor(this.maxTableSize / 2);
      const blocks = chunk([...points.keys()], half);
      for (const src of blocks) for (const dst of blocks) await this.fillBlock(points, src, dst, m);
    }
    return { ...m, provider: this.name, isMock: false, trafficAware: false, unreachable: finalizeMatrix(m) };
  }

  private async fillBlock(points: LatLng[], src: number[], dst: number[], m: { durations: number[][]; distances: number[][] }) {
    const idx = [...new Set([...src, ...dst])];
    const pos = new Map(idx.map((v, i) => [v, i]));
    const url =
      `${this.baseUrl}/table/v1/${this.profile}/${this.coords(idx.map((i) => points[i]))}` +
      `?annotations=duration,distance&sources=${src.map((s) => pos.get(s)).join(';')}&destinations=${dst.map((d) => pos.get(d)).join(';')}`;
    const res = await this.fetchFn(url);
    if (!res.ok) throw new RoutingError(`OSRM table gaf status ${res.status}`);
    const body = await res.json();
    if (body.code !== 'Ok') throw new RoutingError(`OSRM: ${body.message ?? body.code}`);
    src.forEach((s, a) =>
      dst.forEach((d, b) => {
        const dur = body.durations?.[a]?.[b];
        const dist = body.distances?.[a]?.[b];
        if (dur !== null && dur !== undefined) m.durations[s][d] = dur;
        if (dist !== null && dist !== undefined) m.distances[s][d] = dist;
      }),
    );
  }

  async route(points: LatLng[], opts: { steps?: boolean } = {}): Promise<RouteGeometry> {
    // OSRM accepteert veel waypoints; splits grote routes in delen van 90 punten met overlap.
    const parts = points.length > 90 ? splitWithOverlap(points, 90) : [points];
    const out: RouteGeometry = { coordinates: [], distanceM: 0, durationSec: 0, steps: opts.steps ? [] : undefined };
    for (const part of parts) {
      const url = `${this.baseUrl}/route/v1/${this.profile}/${this.coords(part)}?overview=full&geometries=polyline6&steps=${opts.steps ? 'true' : 'false'}`;
      const res = await this.fetchFn(url);
      if (!res.ok) throw new RoutingError(`OSRM route gaf status ${res.status}`);
      const body = await res.json();
      if (body.code !== 'Ok') throw new RoutingError(`OSRM: ${body.message ?? body.code}`);
      const r = body.routes[0];
      const coords = decodePolyline(r.geometry, 6);
      out.coordinates.push(...(out.coordinates.length ? coords.slice(1) : coords));
      out.distanceM += r.distance;
      out.durationSec += r.duration;
      if (opts.steps) {
        for (const leg of r.legs ?? [])
          for (const s of leg.steps ?? [])
            out.steps!.push({
              instruction: osrmInstructionNl(s),
              distanceM: s.distance,
              durationSec: s.duration,
              location: [s.maneuver.location[1], s.maneuver.location[0]],
            });
      }
    }
    return out;
  }
}

function splitWithOverlap<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length - 1; i += size - 1) out.push(arr.slice(i, i + size));
  return out;
}

const MODIFIER_NL: Record<string, string> = {
  left: 'linksaf', right: 'rechtsaf', 'slight left': 'flauw links', 'slight right': 'flauw rechts',
  'sharp left': 'scherp links', 'sharp right': 'scherp rechts', straight: 'rechtdoor', uturn: 'keer om',
};

/** Vertaal een OSRM-manoeuvre naar een Nederlandse instructie. */
export function osrmInstructionNl(step: any): string {
  const type: string = step.maneuver?.type ?? '';
  const mod = MODIFIER_NL[step.maneuver?.modifier ?? ''] ?? '';
  const road = step.name ? ` de ${step.name}` : '';
  const onto = step.name ? ` naar ${step.name}` : '';
  switch (type) {
    case 'depart': return `Vertrek${road ? ' via' + road : ''}`;
    case 'arrive': return 'Je bent aangekomen op je bestemming';
    case 'roundabout':
    case 'rotary': return `Neem op de rotonde afslag ${step.maneuver?.exit ?? ''}${onto}`.trim();
    case 'merge': return `Voeg in${onto}`;
    case 'on ramp': return `Neem de oprit${onto}`;
    case 'off ramp': return `Neem de afrit${onto}`;
    case 'fork': return `Houd ${mod.includes('links') ? 'links' : 'rechts'} aan${onto}`;
    case 'continue':
    case 'new name': return `Ga ${mod || 'rechtdoor'}${onto}`;
    default: return mod ? `Ga ${mod}${onto}` : `Volg${road || ' de weg'}`;
  }
}

/**
 * Google Routes API (computeRouteMatrix / computeRoutes) — met actuele verkeersinformatie
 * (TRAFFIC_AWARE). Kosten per element: houd rekening met n² elementen per matrix.
 */
export class GoogleRoutesProvider implements RoutingProvider {
  readonly name = 'google';
  readonly isMock = false;
  readonly trafficAware = true;
  constructor(private apiKey: string, private fetchFn: FetchLike = fetch as unknown as FetchLike, private blockSize = 25) {}

  private wp(p: LatLng) {
    return { waypoint: { location: { latLng: { latitude: p.lat, longitude: p.lng } } } };
  }

  async matrix(points: LatLng[], opts: { departureTime?: Date; vehicle?: VehicleProfile } = {}): Promise<TravelMatrix> {
    const m = emptyMatrix(points.length);
    const blocks = chunk([...points.keys()], this.blockSize);
    const departure = opts.departureTime && opts.departureTime.getTime() > Date.now() ? opts.departureTime.toISOString() : undefined;
    for (const src of blocks)
      for (const dst of blocks) {
        const res = await this.fetchFn('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': this.apiKey,
            'X-Goog-FieldMask': 'originIndex,destinationIndex,duration,distanceMeters,status,condition',
          },
          body: JSON.stringify({
            origins: src.map((i) => this.wp(points[i])),
            destinations: dst.map((i) => this.wp(points[i])),
            travelMode: 'DRIVE',
            routingPreference: 'TRAFFIC_AWARE',
            ...(departure ? { departureTime: departure } : {}),
          }),
        });
        if (!res.ok) throw new RoutingError(`Google Routes gaf status ${res.status}: ${await res.text()}`);
        const elements: any[] = await res.json();
        for (const e of elements) {
          if (e.condition && e.condition !== 'ROUTE_EXISTS') continue;
          const i = src[e.originIndex], j = dst[e.destinationIndex];
          m.durations[i][j] = Number(String(e.duration ?? '0s').replace('s', ''));
          m.distances[i][j] = e.distanceMeters ?? 0;
        }
      }
    return { ...m, provider: this.name, isMock: false, trafficAware: true, unreachable: finalizeMatrix(m) };
  }

  async route(points: LatLng[], opts: { departureTime?: Date; vehicle?: VehicleProfile; steps?: boolean } = {}): Promise<RouteGeometry> {
    // computeRoutes: max 25 tussenstops per verzoek → splitsen.
    const parts = points.length > 27 ? splitWithOverlap(points, 27) : [points];
    const out: RouteGeometry = { coordinates: [], distanceM: 0, durationSec: 0, steps: opts.steps ? [] : undefined };
    for (const part of parts) {
      const [origin, ...rest] = part;
      const destination = rest.pop()!;
      const res = await this.fetchFn('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.apiKey,
          'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.legs.steps.navigationInstruction,routes.legs.steps.distanceMeters,routes.legs.steps.staticDuration,routes.legs.steps.startLocation',
        },
        body: JSON.stringify({
          origin: this.wp(origin).waypoint,
          destination: this.wp(destination).waypoint,
          intermediates: rest.map((p) => this.wp(p).waypoint),
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
          languageCode: 'nl-NL',
          routeModifiers: { avoidTolls: !!opts.vehicle?.avoidTolls, avoidHighways: !!opts.vehicle?.avoidHighways },
        }),
      });
      if (!res.ok) throw new RoutingError(`Google Routes gaf status ${res.status}`);
      const body = await res.json();
      const r = body.routes?.[0];
      if (!r) throw new RoutingError('Google Routes: geen route gevonden');
      const coords = decodePolyline(r.polyline.encodedPolyline, 5);
      out.coordinates.push(...(out.coordinates.length ? coords.slice(1) : coords));
      out.distanceM += r.distanceMeters;
      out.durationSec += Number(String(r.duration).replace('s', ''));
      if (opts.steps)
        for (const leg of r.legs ?? [])
          for (const s of leg.steps ?? [])
            out.steps!.push({
              instruction: s.navigationInstruction?.instructions ?? '',
              distanceM: s.distanceMeters ?? 0,
              durationSec: Number(String(s.staticDuration ?? '0s').replace('s', '')),
              location: [s.startLocation?.latLng?.latitude ?? 0, s.startLocation?.latLng?.longitude ?? 0],
            });
    }
    return out;
  }
}

/** GraphHopper Directions/Matrix API (cloud of self-hosted). Ondersteunt voertuigprofielen (car, small_truck, bike, ...). */
export class GraphHopperProvider implements RoutingProvider {
  readonly name = 'graphhopper';
  readonly isMock = false;
  readonly trafficAware = false;
  constructor(private apiKey: string, private fetchFn: FetchLike = fetch as unknown as FetchLike, private baseUrl = 'https://graphhopper.com/api/1', private maxPoints = 80) {}

  private profile(v?: VehicleProfile) {
    switch (v?.type) {
      case 'bike':
      case 'ebike': return 'bike';
      case 'scooter': return 'scooter';
      case 'truck': return 'truck';
      case 'van': return 'small_truck';
      default: return 'car';
    }
  }

  async matrix(points: LatLng[], opts: { vehicle?: VehicleProfile } = {}): Promise<TravelMatrix> {
    const m = emptyMatrix(points.length);
    const blocks = chunk([...points.keys()], Math.floor(this.maxPoints / 2));
    const multi = points.length > this.maxPoints;
    for (const src of multi ? blocks : [[...points.keys()]])
      for (const dst of multi ? blocks : [[...points.keys()]]) {
        const res = await this.fetchFn(`${this.baseUrl}/matrix?key=${this.apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from_points: src.map((i) => [points[i].lng, points[i].lat]),
            to_points: dst.map((i) => [points[i].lng, points[i].lat]),
            out_arrays: ['times', 'distances'],
            profile: this.profile(opts.vehicle),
            fail_fast: false,
          }),
        });
        if (!res.ok) throw new RoutingError(`GraphHopper gaf status ${res.status}`);
        const body = await res.json();
        src.forEach((s, a) =>
          dst.forEach((d, b) => {
            const t = body.times?.[a]?.[b];
            const dist = body.distances?.[a]?.[b];
            if (t !== null && t !== undefined) m.durations[s][d] = t;
            if (dist !== null && dist !== undefined) m.distances[s][d] = dist;
          }),
        );
      }
    return { ...m, provider: this.name, isMock: false, trafficAware: false, unreachable: finalizeMatrix(m) };
  }

  async route(points: LatLng[], opts: { vehicle?: VehicleProfile; steps?: boolean } = {}): Promise<RouteGeometry> {
    const parts = points.length > this.maxPoints ? splitWithOverlap(points, this.maxPoints) : [points];
    const out: RouteGeometry = { coordinates: [], distanceM: 0, durationSec: 0, steps: opts.steps ? [] : undefined };
    for (const part of parts) {
      const res = await this.fetchFn(`${this.baseUrl}/route?key=${this.apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ points: part.map((p) => [p.lng, p.lat]), profile: this.profile(opts.vehicle), locale: 'nl', instructions: !!opts.steps, points_encoded: true }),
      });
      if (!res.ok) throw new RoutingError(`GraphHopper gaf status ${res.status}`);
      const body = await res.json();
      const p = body.paths[0];
      const coords = decodePolyline(p.points, 5);
      out.coordinates.push(...(out.coordinates.length ? coords.slice(1) : coords));
      out.distanceM += p.distance;
      out.durationSec += p.time / 1000;
      if (opts.steps)
        for (const ins of p.instructions ?? []) {
          const c = coords[ins.interval?.[0] ?? 0] ?? [0, 0];
          out.steps!.push({ instruction: ins.text, distanceM: ins.distance, durationSec: ins.time / 1000, location: c });
        }
    }
    return out;
  }
}

/**
 * MOCK-routering voor lokale ontwikkeling en tests zonder netwerk.
 * Benadert rijafstand als hemelsbreed × omrijfactor en een gemiddelde snelheid.
 * De UI toont ALTIJD een duidelijke waarschuwing; nooit gebruiken in productie.
 */
export class MockRoutingProvider implements RoutingProvider {
  readonly name = 'mock';
  readonly isMock = true;
  readonly trafficAware = false;
  constructor(private detourFactor = 1.35, private speedKmh = 32) {}

  matrix(points: LatLng[]): Promise<TravelMatrix> {
    const n = points.length;
    const durations = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const distances = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const d = haversineM(points[i], points[j]) * this.detourFactor;
        distances[i][j] = Math.round(d);
        // korte ritten hebben relatief meer vertraging (kruisingen, parkeren)
        durations[i][j] = Math.round(d / ((this.speedKmh * 1000) / 3600) + 25);
      }
    return Promise.resolve({ durations, distances, provider: this.name, isMock: true, trafficAware: false, unreachable: [] });
  }

  async route(points: LatLng[]): Promise<RouteGeometry> {
    const m = await this.matrix(points);
    let distanceM = 0, durationSec = 0;
    for (let i = 0; i < points.length - 1; i++) {
      distanceM += m.distances[i][i + 1];
      durationSec += m.durations[i][i + 1];
    }
    return { coordinates: points.map((p) => [p.lat, p.lng]), distanceM, durationSec, steps: [] };
  }
}

/** Cache voor matrices zodat herberekeningen zonder nieuwe API-calls kunnen. */
export class MatrixCache {
  private map = new Map<string, { matrix: TravelMatrix; at: number }>();
  constructor(private ttlMs = 15 * 60 * 1000, private max = 50) {}
  static key(provider: string, points: LatLng[]) {
    return `${provider}:${points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(';')}`;
  }
  get(key: string): TravelMatrix | undefined {
    const e = this.map.get(key);
    if (!e || Date.now() - e.at > this.ttlMs) return undefined;
    return e.matrix;
  }
  set(key: string, matrix: TravelMatrix) {
    this.map.set(key, { matrix, at: Date.now() });
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
  }
}

/**
 * Bouw een submatrix voor een subset punten uit een eerder opgehaalde matrix — hierdoor kost
 * een herberekening na een levering geen extra API-aanroepen.
 */
export function subMatrix(m: TravelMatrix, indices: number[]): TravelMatrix {
  return {
    ...m,
    durations: indices.map((i) => indices.map((j) => m.durations[i][j])),
    distances: indices.map((i) => indices.map((j) => m.distances[i][j])),
    unreachable: [],
  };
}
